using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using OxyPlot;
using OxyPlot.Axes;
using OxyPlot.Series;
using OxyPlot.WindowsForms;

namespace PviCompanion
{
    public class ChartGenerator
    {
        public Response GenerateChart(PviClient client, Request request)
        {
            var watchId = request.GetString("watchId");
            var width = request.GetInt("width", 800);
            var height = request.GetInt("height", 400);
            var lastN = request.GetInt("lastN", 0);

            var session = client.GetSession(watchId);
            if (session == null)
                return new Response { Id = request.Id, Ok = false, Error = "Watch not found: " + watchId };

            List<TrendSample> samples;
            lock (session.Samples)
            {
                samples = lastN > 0 && lastN < session.Samples.Count
                    ? session.Samples.Skip(session.Samples.Count - lastN).ToList()
                    : session.Samples.ToList();
            }

            if (samples.Count == 0)
                return new Response { Id = request.Id, Ok = false, Error = "No samples yet" };

            var model = new PlotModel
            {
                Title = "PVI Trend - " + watchId,
                TitleFontSize = 12,
                Background = OxyColors.White,
            };

            model.Axes.Add(new DateTimeAxis
            {
                Position = AxisPosition.Bottom,
                Title = "Time",
                StringFormat = "HH:mm:ss.fff",
                MajorGridlineStyle = LineStyle.Solid,
                MajorGridlineColor = OxyColor.FromRgb(230, 230, 230),
                TitleFontSize = 10,
                FontSize = 8,
            });

            model.Axes.Add(new LinearAxis
            {
                Position = AxisPosition.Left,
                Title = "Value",
                MajorGridlineStyle = LineStyle.Solid,
                MajorGridlineColor = OxyColor.FromRgb(230, 230, 230),
                TitleFontSize = 10,
                FontSize = 8,
            });

            var colors = new[]
            {
                OxyColor.FromRgb(31, 119, 180),
                OxyColor.FromRgb(255, 127, 14),
                OxyColor.FromRgb(44, 160, 44),
                OxyColor.FromRgb(214, 39, 40),
                OxyColor.FromRgb(148, 103, 189),
                OxyColor.FromRgb(140, 86, 75),
                OxyColor.FromRgb(227, 119, 194),
                OxyColor.FromRgb(127, 127, 127),
            };

            for (int i = 0; i < session.VariableNames.Count; i++)
            {
                var varName = session.VariableNames[i];
                var series = new LineSeries
                {
                    Title = varName,
                    Color = colors[i % colors.Length],
                    StrokeThickness = 1.5,
                };

                foreach (var sample in samples)
                {
                    double value;
                    if (sample.Values.TryGetValue(varName, out value) && !double.IsNaN(value))
                    {
                        series.Points.Add(new DataPoint(
                            DateTimeAxis.ToDouble(sample.Timestamp.ToLocalTime()),
                            value));
                    }
                }

                model.Series.Add(series);
            }

            model.IsLegendVisible = true;

            try
            {
                using (var stream = new MemoryStream())
                {
                    var exporter = new PngExporter { Width = width, Height = height };
                    exporter.Export(model, stream);
                    var base64 = Convert.ToBase64String(stream.ToArray());

                    return new Response
                    {
                        Id = request.Id, Ok = true,
                        Data = new Dictionary<string, object>
                        {
                            { "format", "png" }, { "width", width }, { "height", height },
                            { "sampleCount", samples.Count }, { "variableCount", session.VariableNames.Count },
                            { "base64", base64 },
                        }
                    };
                }
            }
            catch (System.Exception ex)
            {
                return new Response { Id = request.Id, Ok = false, Error = "Chart error: " + ex.Message };
            }
        }
    }
}
