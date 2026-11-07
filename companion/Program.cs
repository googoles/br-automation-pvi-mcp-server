using System;
using System.Collections.Generic;
using System.IO;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Threading;
using System.Windows.Forms;

namespace PviCompanion
{
    class Program
    {
        static readonly JsonSerializerOptions JsonOpts = new JsonSerializerOptions
        {
            PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
            DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
            NumberHandling = JsonNumberHandling.AllowNamedFloatingPointLiterals,
        };

        static readonly PviClient Client = new PviClient();
        static readonly ChartGenerator Charts = new ChartGenerator();
        static Form? _hiddenForm;

        [STAThread]
        static void Main(string[] args)
        {
            Console.Error.WriteLine("PviCompanion started (x86/.NET Framework). Waiting for commands...");

            _hiddenForm = new Form();
            _hiddenForm.ShowInTaskbar = false;
            _hiddenForm.WindowState = FormWindowState.Minimized;
            _hiddenForm.Opacity = 0;
            _hiddenForm.FormBorderStyle = FormBorderStyle.None;
            _hiddenForm.Size = new System.Drawing.Size(1, 1);

            var stdinThread = new Thread(ReadStdinLoop);
            stdinThread.IsBackground = true;
            stdinThread.Start();

            Application.Run(_hiddenForm);
        }

        static void ReadStdinLoop()
        {
            using (var reader = new StreamReader(Console.OpenStandardInput()))
            {
                string? line;
                while ((line = reader.ReadLine()) != null)
                {
                    if (string.IsNullOrWhiteSpace(line)) continue;
                    var lineCopy = line;
                    _hiddenForm?.Invoke(new Action(() => ProcessLine(lineCopy)));
                }
            }
            _hiddenForm?.Invoke(new Action(() =>
            {
                Client.Disconnect();
                Application.ExitThread();
            }));
        }

        static async void ProcessLine(string line)
        {
            try
            {
                var request = JsonSerializer.Deserialize<Request>(line, JsonOpts);
                if (request == null) return;

                var response = await HandleRequest(request);
                var json = JsonSerializer.Serialize(response, JsonOpts);
                Console.Out.WriteLine(json);
                Console.Out.Flush();
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine("Error: " + ex.Message);
            }
        }

        static async System.Threading.Tasks.Task<Response> HandleRequest(Request request)
        {
            try
            {
                switch (request.Cmd)
                {
                    case "connect": return await Client.Connect(request);
                    case "disconnect": return Client.Disconnect(request);
                    case "startWatch": return Client.StartWatch(request);
                    case "stopWatch": return Client.StopWatch(request);
                    case "getData": return Client.GetData(request);
                    case "getChart": return Charts.GenerateChart(Client, request);
                    case "getStatus": return Client.GetStatus(request);
                    case "readVariable": return await Client.ReadVariable(request);
                    case "writeVariable": return await Client.WriteVariable(request);
                    case "ping": return new Response { Id = request.Id, Ok = true,
                        Data = new Dictionary<string, object> { { "pong", true } } };
                    default: return new Response { Id = request.Id, Ok = false, Error = "Unknown: " + request.Cmd };
                }
            }
            catch (Exception ex)
            {
                return new Response { Id = request.Id, Ok = false, Error = ex.Message };
            }
        }
    }

    public class Request
    {
        public int Id { get; set; }
        public string Cmd { get; set; } = "";
        public Dictionary<string, JsonElement>? Params { get; set; }

        public string GetString(string key, string defaultValue = "")
        {
            if (Params != null && Params.TryGetValue(key, out var val) && val.ValueKind == JsonValueKind.String)
                return val.GetString() ?? defaultValue;
            return defaultValue;
        }

        public int GetInt(string key, int defaultValue = 0)
        {
            if (Params != null && Params.TryGetValue(key, out var val) && val.ValueKind == JsonValueKind.Number)
                return val.GetInt32();
            return defaultValue;
        }
    }

    public class Response
    {
        public int Id { get; set; }
        public bool Ok { get; set; }
        public Dictionary<string, object>? Data { get; set; }
        public string? Error { get; set; }
    }
}
