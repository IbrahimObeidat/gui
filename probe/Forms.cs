// Throwaway: a window somebody types in. C# 5, for Windows PowerShell's compiler.
using System;
using System.Drawing;
using System.Threading;
using System.Windows.Forms;

namespace Probe {
  public class Editor {
    Form form; TextBox box; readonly ManualResetEvent ready = new ManualResetEvent(false);
    public Editor() {
      Thread t = new Thread(Run);
      t.SetApartmentState(ApartmentState.STA); t.IsBackground = true; t.Start();
      ready.WaitOne(10000);
    }
    void Run() {
      form = new Form(); form.Text = "Somebody's editor"; form.StartPosition = FormStartPosition.Manual;
      form.Bounds = new Rectangle(60, 40, 900, 640);
      box = new TextBox(); box.Multiline = true; box.Dock = DockStyle.Fill; box.Font = new Font("Consolas", 14);
      form.Controls.Add(box);
      form.Shown += delegate { form.Activate(); box.Focus(); ready.Set(); };
      Application.Run(form);
    }
    public IntPtr Window { get { return (IntPtr)form.Invoke(new Func<IntPtr>(delegate { return form.Handle; })); } }
    public string Text { get { return (string)form.Invoke(new Func<string>(delegate { return box.Text; })); } }
    public void Close() { form.Invoke(new MethodInvoker(delegate { form.Close(); })); }
  }
}
