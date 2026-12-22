// Throwaway: stands in for a Gui that quits with an update waiting. Its window closes, then it starts
// the installer, as Electron's quit event comes after the last window has closed. C# 5.
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Windows.Forms;

static class StandIn {
  [STAThread]
  static void Main(string[] args) {
    Form form = new Form();
    form.Text = "Stands in for Gui"; form.StartPosition = FormStartPosition.CenterScreen; form.Size = new Size(760, 520);
    form.Shown += delegate { form.Activate(); };
    Application.Run(form);
    ProcessStartInfo start = new ProcessStartInfo(args[0], "--updated /S");
    start.UseShellExecute = false;
    int id = Process.Start(start).Id;
    File.WriteAllText(args[1] + ".part", id.ToString());
    File.Move(args[1] + ".part", args[1]);
  }
}
