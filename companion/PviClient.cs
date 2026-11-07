using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text.Json;
using System.Threading;
using BR.AN.PviServices;
using PviVariable = BR.AN.PviServices.Variable;
using PviCpu = BR.AN.PviServices.Cpu;
using PviService = BR.AN.PviServices.Service;

namespace PviCompanion
{
    public class PviClient
    {
        private PviService? _service;
        private PviCpu? _cpu;
        private bool _connected;
        private readonly ConcurrentDictionary<string, WatchSession> _sessions = new ConcurrentDictionary<string, WatchSession>();

        public bool IsConnected => _connected;

        public async System.Threading.Tasks.Task<Response> Connect(Request request)
        {
            var ip = request.GetString("ip", "127.0.0.1");
            var port = request.GetInt("port", 11169);

            try
            {
                Disconnect();
                _service = new PviService("PviCompanion");
                _cpu = new PviCpu(_service, "cpu");
                _cpu.Connection.DeviceType = DeviceType.ANSLTcp;
                _cpu.Connection.ANSLTcp.DestinationIpAddress = ip;

                bool done = false;
                string? error = null;

                _cpu.Connected += (s, e) =>
                {
                    if (e.ErrorCode == 0) { _connected = true; Console.Error.WriteLine("CPU connected: " + ip); }
                    else { error = "PVI " + e.ErrorCode + ": " + e.ErrorText; Console.Error.WriteLine("CPU err: " + error); }
                    done = true;
                };
                _cpu.Error += (s, e) => { error = "PVI " + e.ErrorCode + ": " + e.ErrorText; done = true; };

                _service.Connect();
                _cpu.Connect();

                var deadline = DateTime.UtcNow.AddSeconds(15);
                while (!done && DateTime.UtcNow < deadline)
                    await System.Threading.Tasks.Task.Delay(100);

                if (!done) return new Response { Id = request.Id, Ok = false, Error = "Timeout: " + ip };
                if (error != null) return new Response { Id = request.Id, Ok = false, Error = error };

                return new Response
                {
                    Id = request.Id, Ok = true,
                    Data = new Dictionary<string, object> { { "connected", true }, { "ip", ip }, { "port", port } }
                };
            }
            catch (System.Exception ex) { return new Response { Id = request.Id, Ok = false, Error = ex.Message }; }
        }

        public Response Disconnect(Request? request = null)
        {
            foreach (var s in _sessions.Values) s.Stop();
            _sessions.Clear();
            try { _cpu?.Disconnect(); _service?.Disconnect(); } catch { }
            _cpu = null; _service = null; _connected = false;
            return new Response
            {
                Id = request?.Id ?? 0, Ok = true,
                Data = new Dictionary<string, object> { { "disconnected", true } }
            };
        }

        public Response StartWatch(Request request)
        {
            if (!_connected || _cpu == null)
                return new Response { Id = request.Id, Ok = false, Error = "Not connected" };

            var intervalMs = request.GetInt("intervalMs", 100);
            var maxSamples = request.GetInt("maxSamples", 10000);
            var watchId = Guid.NewGuid().ToString("N").Substring(0, 8);

            JsonElement varsEl;
            if (request.Params == null || !request.Params.TryGetValue("variables", out varsEl))
                return new Response { Id = request.Id, Ok = false, Error = "No variables" };

            var varDefs = new List<Tuple<string, string>>();
            foreach (var v in varsEl.EnumerateArray())
            {
                var name = v.GetProperty("name").GetString() ?? "";
                var dt = v.GetProperty("dataType").GetString() ?? "REAL";
                varDefs.Add(Tuple.Create(name, dt));
            }

            var session = new WatchSession(watchId, _cpu, varDefs, intervalMs, maxSamples);
            _sessions[watchId] = session;
            session.Start();

            return new Response
            {
                Id = request.Id, Ok = true,
                Data = new Dictionary<string, object>
                {
                    { "watchId", watchId }, { "variableCount", varDefs.Count },
                    { "intervalMs", intervalMs }, { "status", "started" }
                }
            };
        }

        public Response StopWatch(Request request)
        {
            var watchId = request.GetString("watchId");
            WatchSession? session;
            if (_sessions.TryRemove(watchId, out session))
            {
                session.Stop();
                return new Response
                {
                    Id = request.Id, Ok = true,
                    Data = new Dictionary<string, object> { { "watchId", watchId }, { "samplesCollected", session.Samples.Count } }
                };
            }
            return new Response { Id = request.Id, Ok = false, Error = "Watch not found: " + watchId };
        }

        public Response GetData(Request request)
        {
            var watchId = request.GetString("watchId");
            var lastN = request.GetInt("lastN", 0);
            WatchSession? session;
            if (!_sessions.TryGetValue(watchId, out session))
                return new Response { Id = request.Id, Ok = false, Error = "Watch not found: " + watchId };

            List<TrendSample> samples;
            lock (session.Samples)
            {
                samples = lastN > 0 && lastN < session.Samples.Count
                    ? session.Samples.Skip(session.Samples.Count - lastN).ToList() : session.Samples.ToList();
            }
            return new Response
            {
                Id = request.Id, Ok = true,
                Data = new Dictionary<string, object>
                {
                    { "watchId", watchId }, { "sampleCount", samples.Count },
                    { "variables", session.VariableNames },
                    { "samples", samples.Select(s => new Dictionary<string, object>
                    {
                        { "timestamp", s.Timestamp.ToString("o") },
                        { "values", s.Values }
                    }).ToList() }
                }
            };
        }

        public WatchSession? GetSession(string watchId)
        {
            WatchSession? s;
            _sessions.TryGetValue(watchId, out s);
            return s;
        }

        public Response GetStatus(Request request)
        {
            return new Response
            {
                Id = request.Id, Ok = true,
                Data = new Dictionary<string, object>
                {
                    { "connected", _connected },
                    { "sessionCount", _sessions.Count },
                    { "activeSessions", _sessions.Keys.ToList() }
                }
            };
        }

        public async System.Threading.Tasks.Task<Response> ReadVariable(Request request)
        {
            if (!_connected || _cpu == null)
                return new Response { Id = request.Id, Ok = false, Error = "Not connected" };

            var name = request.GetString("name");
            if (string.IsNullOrEmpty(name))
                return new Response { Id = request.Id, Ok = false, Error = "name is required" };

            var uniqueName = "rd_" + Guid.NewGuid().ToString("N").Substring(0, 8);
            var addr = name.Replace("::", "\\");
            var variable = new PviVariable(_cpu, uniqueName);
            variable.Address = addr;
            variable.Active = true;
            variable.RefreshTime = 200;

            string? value = null;
            string? error = null;
            bool done = false;

            variable.ValueChanged += (s, e) => {
                if (!done) { value = ((PviVariable)s).Value?.ToString() ?? ""; done = true; }
            };
            variable.Error += (s, e) => {
                if (!done) { error = $"PVI {e.ErrorCode}: {e.ErrorText}"; done = true; }
            };

            try
            {
                variable.Connect();
                var deadline = DateTime.UtcNow.AddSeconds(5);
                while (!done && DateTime.UtcNow < deadline)
                    await System.Threading.Tasks.Task.Delay(50);

                if (!done) return new Response { Id = request.Id, Ok = false, Error = $"Timeout reading {name}" };
                if (error != null) return new Response { Id = request.Id, Ok = false, Error = error };
                return new Response
                {
                    Id = request.Id, Ok = true,
                    Data = new Dictionary<string, object> { { "name", name }, { "value", value ?? "" } }
                };
            }
            finally { try { variable.Disconnect(); } catch { } }
        }

        public async System.Threading.Tasks.Task<Response> WriteVariable(Request request)
        {
            if (!_connected || _cpu == null)
                return new Response { Id = request.Id, Ok = false, Error = "Not connected" };

            var name = request.GetString("name");
            var value = request.GetString("value");
            if (string.IsNullOrEmpty(name))
                return new Response { Id = request.Id, Ok = false, Error = "name is required" };

            var uniqueName = "wr_" + Guid.NewGuid().ToString("N").Substring(0, 8);
            var addr = name.Replace("::", "\\");
            var variable = new PviVariable(_cpu, uniqueName);
            variable.Address = addr;
            variable.Active = true;

            string? error = null;
            bool connected = false;

            variable.Connected += (s, e) => {
                if (e.ErrorCode == 0) connected = true;
                else error = $"PVI {e.ErrorCode}: {e.ErrorText}";
            };
            variable.Error += (s, e) => { error = $"PVI {e.ErrorCode}: {e.ErrorText}"; };

            try
            {
                variable.Connect();
                var deadline = DateTime.UtcNow.AddSeconds(5);
                while (!connected && error == null && DateTime.UtcNow < deadline)
                    await System.Threading.Tasks.Task.Delay(50);

                if (error != null) return new Response { Id = request.Id, Ok = false, Error = error };
                if (!connected) return new Response { Id = request.Id, Ok = false, Error = $"Timeout connecting to {name}" };

                variable.Value = value;
                await System.Threading.Tasks.Task.Delay(300);
                var readBack = variable.Value?.ToString() ?? "";

                return new Response
                {
                    Id = request.Id, Ok = true,
                    Data = new Dictionary<string, object>
                    {
                        { "name", name }, { "requestedValue", value }, { "currentValue", readBack }
                    }
                };
            }
            finally { try { variable.Disconnect(); } catch { } }
        }
    }

    public class WatchSession
    {
        public string Id { get; }
        public List<string> VariableNames { get; } = new List<string>();
        public List<TrendSample> Samples { get; } = new List<TrendSample>();
        public int MaxSamples { get; }

        private readonly List<PviVariable> _variables = new List<PviVariable>();
        private readonly ConcurrentDictionary<string, double> _latestValues = new ConcurrentDictionary<string, double>();
        private Timer? _timer;
        private readonly int _intervalMs;

        public WatchSession(string id, PviCpu cpu, List<Tuple<string, string>> varDefs, int intervalMs, int maxSamples)
        {
            Id = id;
            MaxSamples = maxSamples;
            _intervalMs = intervalMs;

            foreach (var def in varDefs)
            {
                var name = def.Item1;
                var addr = name.Replace(":", "\\");
                var variable = new PviVariable(cpu, "w_" + id + "_" + addr.Replace("\\", "_"));
                variable.Address = addr;
                variable.Active = true;
                variable.RefreshTime = intervalMs;

                var varName = name;
                variable.ValueChanged += (s, e) =>
                {
                    var pv = (PviVariable)s;
                    try
                    {
                        var rawVal = pv.Value;
                        if (rawVal == null) return;
                        var strVal = rawVal.ToString() ?? "";

                        // Try numeric parse first
                        double dval;
                        if (double.TryParse(strVal, NumberStyles.Any, CultureInfo.InvariantCulture, out dval))
                        {
                            _latestValues[varName] = dval;
                        }
                        // Handle BOOL: True/False -> 1/0
                        else if (strVal.Equals("True", StringComparison.OrdinalIgnoreCase) || strVal == "1")
                        {
                            _latestValues[varName] = 1.0;
                        }
                        else if (strVal.Equals("False", StringComparison.OrdinalIgnoreCase) || strVal == "0")
                        {
                            _latestValues[varName] = 0.0;
                        }
                    }
                    catch { }
                };

                variable.Connected += (s, e) =>
                {
                    Console.Error.WriteLine("  Var " + addr + ": ready (err=" + e.ErrorCode + ")");
                };

                _variables.Add(variable);
                VariableNames.Add(name);
                _latestValues[name] = double.NaN;
            }
        }

        public void Start()
        {
            foreach (var v in _variables)
            {
                try { v.Connect(); Console.Error.WriteLine("  Var connect: " + v.Address); }
                catch (System.Exception ex) { Console.Error.WriteLine("  Var err: " + v.Address + ": " + ex.Message); }
            }
            _timer = new Timer(SnapshotValues, null, Math.Max(_intervalMs, 500), _intervalMs);
        }

        public void Stop()
        {
            if (_timer != null) { _timer.Dispose(); _timer = null; }
            foreach (var v in _variables) { try { v.Disconnect(); } catch { } }
        }

        private void SnapshotValues(object? state)
        {
            var values = new Dictionary<string, double>();
            foreach (var kv in _latestValues)
                values[kv.Key] = kv.Value;

            lock (Samples)
            {
                Samples.Add(new TrendSample { Timestamp = DateTime.UtcNow, Values = values });
                while (Samples.Count > MaxSamples) Samples.RemoveAt(0);
            }
        }
    }

    public class TrendSample
    {
        public DateTime Timestamp { get; set; }
        public Dictionary<string, double> Values { get; set; } = new Dictionary<string, double>();
    }
}
