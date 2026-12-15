using System;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Windows.Forms;

static class PortableLauncher {
  static int Main() {
    string root = AppDomain.CurrentDomain.BaseDirectory;
    string bin = Path.Combine(root, "bin");
    string entry = Path.Combine(root, "Resources", "main.js");
    string runtime = Path.Combine(bin, "bun.exe");
    if (!File.Exists(entry) || !File.Exists(runtime)) {
      MessageBox.Show("Extract the whole ZIP before opening Hodges. Keep bin and Resources beside hodges.exe.",
        "Hodges", MessageBoxButtons.OK, MessageBoxIcon.Error);
      return 1;
    }

    var start = new ProcessStartInfo {
      FileName = runtime,
      Arguments = "\"" + entry + "\"",
      WorkingDirectory = bin,
      UseShellExecute = false,
      CreateNoWindow = true
    };

    try {
      using (var host = Process.Start(start)) {
        host.WaitForExit();
        return host.ExitCode;
      }
    } catch (Win32Exception) {
      MessageBox.Show("Windows could not start Hodges. Check that you can run bin\\bun.exe.",
        "Hodges", MessageBoxButtons.OK, MessageBoxIcon.Error);
      return 1;
    }
  }
}
