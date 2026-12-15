using System;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Windows.Forms;
using Microsoft.Win32;

static class PortableLauncher {
  const string WebView2Key = @"Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}";
  const string WebView2Download = "https://developer.microsoft.com/microsoft-edge/webview2/consumer/";

  static bool HasWebView2Version(string key) {
    try {
      Version version;
      string value = Registry.GetValue(key + WebView2Key, "pv", null) as string;
      return Version.TryParse(value, out version) && version > new Version(0, 0, 0, 0);
    } catch (UnauthorizedAccessException) {
      return false;
    } catch (System.Security.SecurityException) {
      return false;
    }
  }

  static void OfferWebView2Download() {
    var choice = MessageBox.Show(
      "Hodges couldn't find the Microsoft Edge WebView2 Runtime it needs to display its window.\n\n" +
      "Open Microsoft's download page? Install the Evergreen Runtime, then open Hodges again.",
      "Hodges", MessageBoxButtons.YesNo, MessageBoxIcon.Information, MessageBoxDefaultButton.Button2);
    if (choice != DialogResult.Yes) return;
    try {
      Process.Start(new ProcessStartInfo(WebView2Download) { UseShellExecute = true });
    } catch (Win32Exception) {
      MessageBox.Show("Could not open your browser. Download WebView2 from:\n" + WebView2Download,
        "Hodges", MessageBoxButtons.OK, MessageBoxIcon.Error);
    }
  }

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
    if (!HasWebView2Version(@"HKEY_CURRENT_USER\Software\") &&
        !HasWebView2Version(@"HKEY_LOCAL_MACHINE\SOFTWARE\WOW6432Node\")) {
      OfferWebView2Download();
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
