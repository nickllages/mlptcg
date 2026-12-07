// MLPTCG-Setup.exe: a small Windows installer that downloads everything it needs.
//
// It installs for the current Windows user only (no administrator prompt) into %LOCALAPPDATA%\Programs\MLPTCG:
//   1. a private copy of Python (the official "embeddable" package from python.org, checked against a fixed SHA-256),
//   2. the latest MLPTCG from GitHub (the same code the app's own updater installs later),
//   3. Start Menu / Desktop shortcuts, optionally a "start when Windows starts" shortcut,
//   4. an entry in Windows' Installed apps with an uninstaller.
// Before that it looks for older copies of MLPTCG on this PC (also from when it was called "Harmony Deck Lab"),
// stops them and removes their program files and shortcuts. Their data (db\, config.json) moves into the new install
// when it has none; git clones (developer copies) are never touched. See OldVersions below.
// The optional AI assistant is installed by MLPTCG itself on first start (server/ai_setup.py), with a progress bar.
//
// Build with the C# compiler that ships with Windows (no downloads): python scripts/build_installer.py
//
// Silent install (no window):  MLPTCG-Setup.exe /silent [/dir=PATH] [/desktop=0] [/startup=1] [/ai=qwen3:8b|qwen3:4b]
// Exit code 0 on success. Setting MLPTCG_SETUP_TEST=1 puts shortcuts in %TEMP%\mlptcg-setup-test and uses a separate
// Installed-apps entry, so a test install doesn't touch the real ones; it then looks for older copies only in the
// folders listed in MLPTCG_SETUP_TEST_SEARCH (separated by ;) and in the test shortcut folders.
// Written for C# 5 (the compiler in .NET Framework 4), so no string interpolation or ?. operators.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Management;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: System.Reflection.AssemblyTitle("MLPTCG Setup")]
[assembly: System.Reflection.AssemblyDescription("Installs MLPTCG, the My Little Pony TCG deck builder and simulator")]
[assembly: System.Reflection.AssemblyProduct("MLPTCG")]
[assembly: System.Reflection.AssemblyCompany("MLPTCG (github.com/nickllages/mlptcg)")]
[assembly: System.Reflection.AssemblyCopyright("Fan-made, free and open source")]
[assembly: System.Reflection.AssemblyVersion("1.0.0.0")]
[assembly: System.Reflection.AssemblyFileVersion("1.0.0.0")]

static class Setup
{
    public const string Repo = "nickllages/mlptcg";
    public const string PythonUrl = "https://www.python.org/ftp/python/3.12.10/python-3.12.10-embed-amd64.zip";
    public const string PythonSha256 = "4acbed6dd1c744b0376e3b1cf57ce906f9dc9e95e68824584c8099a63025a3c3";
    public static readonly bool Test = Environment.GetEnvironmentVariable("MLPTCG_SETUP_TEST") == "1";
    public static readonly string UninstallKey = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\MLPTCG" + (Test ? "-Test" : "");
    public const string UninstallerName = "Uninstall MLPTCG.exe";
    public static readonly Color Accent = Color.FromArgb(214, 68, 140);

    public static string DefaultDir()
    {
        return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "MLPTCG");
    }
    static string TestDir(string name)
    {
        string d = Path.Combine(Path.GetTempPath(), "mlptcg-setup-test", name);
        Directory.CreateDirectory(d);
        return d;
    }
    public static string StartMenuDir() { return Test ? TestDir("StartMenu") : Environment.GetFolderPath(Environment.SpecialFolder.Programs); }
    public static string DesktopDir() { return Test ? TestDir("Desktop") : Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory); }
    public static string StartupDir() { return Test ? TestDir("Startup") : Environment.GetFolderPath(Environment.SpecialFolder.Startup); }

    // The files that start the app, in every version: today's, and from when it was called "Harmony Deck Lab".
    public static readonly string[] Launchers = { "MLPTCG.vbs", "Start MLPTCG.cmd", "Harmony Deck Lab.vbs", "Start Deck Lab.cmd" };

    public static bool IsInstall(string dir)
    {
        if (!File.Exists(Path.Combine(dir, "server", "app.py"))) return false;
        foreach (string l in Launchers) if (File.Exists(Path.Combine(dir, l))) return true;
        return false;
    }

    // Stops MLPTCG's server if it runs from this folder (with the installer's Python or any other), so its files can
    // be replaced or removed.
    public static void StopRunning(string dir)
    {
        string root = Path.GetFullPath(dir).TrimEnd('\\').ToLowerInvariant() + "\\";
        foreach (KeyValuePair<int, string> p in PythonProcesses())
        {
            string cl = p.Value.ToLowerInvariant();
            if (cl.Contains(root + "server\\") || cl.Contains(root + "runtime\\"))
            {
                try { Process proc = Process.GetProcessById(p.Key); proc.Kill(); proc.WaitForExit(5000); } catch { }
            }
        }
        // Without WMI (rare), at least the installer's own Python can be found by its location.
        foreach (string name in new string[] { "pythonw", "python" })
        {
            foreach (Process p in Process.GetProcessesByName(name))
            {
                try { if (p.MainModule.FileName.ToLowerInvariant().StartsWith(root + "runtime\\")) { p.Kill(); p.WaitForExit(5000); } }
                catch { }
            }
        }
    }

    // Running Python processes: id -> program path and command line.
    public static List<KeyValuePair<int, string>> PythonProcesses()
    {
        List<KeyValuePair<int, string>> list = new List<KeyValuePair<int, string>>();
        try
        {
            using (ManagementObjectSearcher q = new ManagementObjectSearcher(
                "SELECT ProcessId, ExecutablePath, CommandLine FROM Win32_Process WHERE Name='python.exe' OR Name='pythonw.exe'"))
            {
                foreach (ManagementObject o in q.Get())
                {
                    string text = (o["ExecutablePath"] as string ?? "") + " " + (o["CommandLine"] as string ?? "");
                    list.Add(new KeyValuePair<int, string>(Convert.ToInt32(o["ProcessId"]), text));
                }
            }
        }
        catch { }
        return list;
    }

    public static void Shortcut(string path, string vbs, string mode, string dir, string description)
    {
        Type t = Type.GetTypeFromProgID("WScript.Shell");
        dynamic sh = Activator.CreateInstance(t);
        dynamic lnk = sh.CreateShortcut(path);
        lnk.TargetPath = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.System), "wscript.exe");
        lnk.Arguments = "\"" + vbs + "\" " + mode;
        lnk.WorkingDirectory = dir;
        lnk.IconLocation = Path.Combine(dir, "web", "icons", "app.ico") + ",0";
        lnk.Description = description;
        lnk.Save();
    }

    public static void DeleteQuietly(string path) { try { if (File.Exists(path)) File.Delete(path); } catch { } }
}

static class Program
{
    [STAThread]
    static int Main(string[] args)
    {
        ServicePointManager.SecurityProtocol = (SecurityProtocolType)3072;  // TLS 1.2
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        if (args.Length > 0 && args[0].Equals("/uninstall", StringComparison.OrdinalIgnoreCase)) return Uninstaller.Run(args);
        if (Array.Exists(args, a => a.Equals("/silent", StringComparison.OrdinalIgnoreCase))) return SetupForm.Silent(args);
        Application.Run(new SetupForm());
        return 0;
    }
}

class SetupForm : Form
{
    FlowLayoutPanel options, progress, done;
    TextBox dirBox;
    CheckBox desktop, startup, ai, launch;
    RadioButton ai8, ai4;
    Label aiNote, status, detail, doneText;
    ProgressBar bar;
    Button installBtn, cancelBtn, finishBtn;
    string installDir;
    bool working;
    string error;
    public List<string> Result = new List<string>();  // what happened to older versions (for silent installs and tests)

    public static int Silent(string[] args)
    {
        string dir = Setup.DefaultDir(), model = null;
        bool wantDesktop = true, wantStartup = false;
        foreach (string a in args)
        {
            int eq = a.IndexOf('=');
            if (eq < 0) continue;
            string k = a.Substring(0, eq).ToLowerInvariant(), v = a.Substring(eq + 1);
            if (k == "/dir") dir = Path.GetFullPath(Environment.ExpandEnvironmentVariables(v));
            else if (k == "/desktop") wantDesktop = v != "0";
            else if (k == "/startup") wantStartup = v == "1";
            else if (k == "/ai" && (v == "qwen3:8b" || v == "qwen3:4b")) model = v;
        }
        SetupForm f = new SetupForm();  // never shown: Ui() does nothing without a window
        Directory.CreateDirectory(dir);
        f.installDir = dir;
        f.Install(dir, wantDesktop, wantStartup, model);
        if (f.error != null) { Console.Error.WriteLine(f.error); return 1; }
        // Silent installs note what they did about older versions next to the app (setup.log), for support and tests.
        try { File.WriteAllText(Path.Combine(dir, "setup.log"), DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + " installed\r\n" + string.Join("\r\n", f.Result.ToArray()) + "\r\n"); } catch { }
        return 0;
    }

    const int W = 500;  // content width at 96 DPI

    public SetupForm()
    {
        SuspendLayout();
        AutoScaleDimensions = new SizeF(96F, 96F);
        AutoScaleMode = AutoScaleMode.Dpi;
        Text = "MLPTCG Setup";
        Font = new Font("Segoe UI", 9.75F);
        FormBorderStyle = FormBorderStyle.FixedDialog;
        MaximizeBox = false;
        StartPosition = FormStartPosition.CenterScreen;
        ClientSize = new Size(W + 40, 610);
        BackColor = Color.White;
        try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }

        Label header = new Label();
        header.Text = "  MLPTCG";
        header.Font = new Font("Segoe UI Semibold", 18F);
        header.ForeColor = Color.White;
        header.BackColor = Setup.Accent;
        header.Dock = DockStyle.Top;
        header.Height = 56;
        header.TextAlign = ContentAlignment.MiddleLeft;

        options = Page();
        progress = Page();
        done = Page();
        BuildOptions();
        BuildProgress();
        BuildDone();
        Controls.Add(options);
        Controls.Add(progress);
        Controls.Add(done);
        Controls.Add(header);
        progress.Visible = false;
        done.Visible = false;
        ResumeLayout(false);
        FormClosing += delegate(object s, FormClosingEventArgs e)
        {
            if (working && MessageBox.Show(this, "Setup is still working. Stop it?", "MLPTCG Setup", MessageBoxButtons.YesNo, MessageBoxIcon.Question) != DialogResult.Yes)
                e.Cancel = true;
        };
    }

    FlowLayoutPanel Page()
    {
        FlowLayoutPanel p = new FlowLayoutPanel();
        p.Dock = DockStyle.Fill;
        p.FlowDirection = FlowDirection.TopDown;
        p.WrapContents = false;
        p.AutoScroll = true;
        p.Padding = new Padding(20, 16, 20, 12);
        return p;
    }

    Label Text_(FlowLayoutPanel p, string text, float size, bool bold, Color color, int indent)
    {
        Label l = new Label();
        l.Text = text;
        l.AutoSize = true;
        l.MaximumSize = new Size(W - indent, 0);
        l.Margin = new Padding(indent, 0, 0, 8);
        l.ForeColor = color;
        if (size > 0 || bold) l.Font = new Font("Segoe UI" + (bold ? " Semibold" : ""), size > 0 ? size : 9.75F);
        p.Controls.Add(l);
        return l;
    }

    CheckBox Check(FlowLayoutPanel p, string text, bool on)
    {
        CheckBox c = new CheckBox();
        c.Text = text;
        c.Checked = on;
        c.AutoSize = true;
        c.MaximumSize = new Size(W, 0);
        c.Margin = new Padding(0, 4, 0, 2);
        p.Controls.Add(c);
        return c;
    }

    void BuildOptions()
    {
        Text_(options, "Install MLPTCG", 14F, true, Color.Black, 0);
        Text_(options, "The deck builder, card database, simulator and online play, in its own window on this PC. Setup downloads what it needs (about 30 MB) and keeps MLPTCG up to date by itself.", 0, false, Color.DimGray, 0);

        Text_(options, "Install to", 0, true, Color.Black, 0).Margin = new Padding(0, 6, 0, 2);
        FlowLayoutPanel row = new FlowLayoutPanel();
        row.AutoSize = true;
        row.WrapContents = false;
        row.Margin = new Padding(0, 0, 0, 8);
        dirBox = new TextBox();
        dirBox.Width = W - 100;
        dirBox.Text = Setup.DefaultDir();
        Button browse = new Button();
        browse.Text = "Browse…";
        browse.AutoSize = true;
        browse.Click += delegate
        {
            FolderBrowserDialog f = new FolderBrowserDialog();
            f.Description = "Choose where to install MLPTCG";
            f.SelectedPath = Directory.Exists(dirBox.Text) ? dirBox.Text : Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            if (f.ShowDialog(this) == DialogResult.OK) dirBox.Text = f.SelectedPath;
        };
        row.Controls.Add(dirBox);
        row.Controls.Add(browse);
        options.Controls.Add(row);

        Text_(options, "Options", 0, true, Color.Black, 0).Margin = new Padding(0, 6, 0, 0);
        desktop = Check(options, "Add a shortcut to the Desktop (one is always added to the Start Menu)", true);
        startup = Check(options, "Start MLPTCG in the background when Windows starts", false);
        Text_(options, "So phones and friends on your Wi-Fi can connect any time.", 8.5F, false, Color.DimGray, 18).Margin = new Padding(18, 0, 0, 4);

        ai = Check(options, "Add the AI deck assistant (optional; you can also add it later from the app)", false);
        ai.Margin = new Padding(0, 10, 0, 2);
        ai8 = new RadioButton();
        ai4 = new RadioButton();
        ulong ram = 0;
        try { ram = new Microsoft.VisualBasic.Devices.ComputerInfo().TotalPhysicalMemory; } catch { }
        double gb = ram / 1073741824.0;
        ai8.Text = "Qwen3 8B: best answers. About 7 GB to download; needs 16 GB of memory";
        ai4.Text = "Qwen3 4B: lighter. About 4.5 GB to download; works with 8 GB of memory";
        foreach (RadioButton r in new RadioButton[] { ai8, ai4 })
        {
            r.AutoSize = true;
            r.MaximumSize = new Size(W - 24, 0);
            r.Margin = new Padding(24, 2, 0, 2);
            r.Enabled = false;
            options.Controls.Add(r);
        }
        if (gb >= 15) ai8.Checked = true; else ai4.Checked = true;
        string mem = gb > 0 ? "This PC has " + Math.Round(gb) + " GB of memory. " : "";
        aiNote = Text_(options, mem + "It installs Ollama from ollama.com (checked for its digital signature) and the model, then runs privately on this PC. MLPTCG shows the progress when it opens.", 8.5F, false, Color.DimGray, 24);
        aiNote.Enabled = false;
        ai.CheckedChanged += delegate { ai8.Enabled = ai4.Enabled = aiNote.Enabled = ai.Checked; };

        FlowLayoutPanel buttons = new FlowLayoutPanel();
        buttons.AutoSize = true;
        buttons.FlowDirection = FlowDirection.RightToLeft;
        buttons.Width = W;
        buttons.MinimumSize = new Size(W, 0);
        buttons.Margin = new Padding(0, 14, 0, 0);
        installBtn = new Button();
        installBtn.Text = "Install";
        installBtn.AutoSize = true;
        installBtn.MinimumSize = new Size(96, 30);
        installBtn.BackColor = Setup.Accent;
        installBtn.ForeColor = Color.White;
        installBtn.FlatStyle = FlatStyle.Flat;
        installBtn.FlatAppearance.BorderSize = 0;
        installBtn.Click += delegate { StartInstall(); };
        cancelBtn = new Button();
        cancelBtn.Text = "Cancel";
        cancelBtn.AutoSize = true;
        cancelBtn.MinimumSize = new Size(86, 30);
        cancelBtn.Click += delegate { Close(); };
        buttons.Controls.Add(installBtn);
        buttons.Controls.Add(cancelBtn);
        options.Controls.Add(buttons);
        AcceptButton = installBtn;
        Text_(options, "Fan-made and free. Not affiliated with Kayou or Hasbro.", 8F, false, Color.Gray, 0).Margin = new Padding(0, 10, 0, 0);
    }

    void BuildProgress()
    {
        Text_(progress, "Installing MLPTCG", 14F, true, Color.Black, 0);
        status = Text_(progress, "Starting…", 0, false, Color.Black, 0);
        bar = new ProgressBar();
        bar.Width = W;
        bar.Height = 22;
        bar.Margin = new Padding(0, 4, 0, 6);
        progress.Controls.Add(bar);
        detail = Text_(progress, "", 8.5F, false, Color.DimGray, 0);
    }

    void BuildDone()
    {
        Text_(done, "MLPTCG is installed", 14F, true, Color.Black, 0);
        doneText = Text_(done, "", 0, false, Color.Black, 0);
        launch = Check(done, "Open MLPTCG now", true);
        finishBtn = new Button();
        finishBtn.Text = "Finish";
        finishBtn.AutoSize = true;
        finishBtn.MinimumSize = new Size(96, 30);
        finishBtn.Margin = new Padding(W - 96, 16, 0, 0);
        finishBtn.Click += delegate
        {
            if (launch.Checked)
            {
                try { Process.Start(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.System), "wscript.exe"), "\"" + Path.Combine(installDir, "MLPTCG.vbs") + "\" app"); }
                catch (Exception ex) { MessageBox.Show(this, "Couldn't open MLPTCG: " + ex.Message, "MLPTCG Setup"); }
            }
            Close();
        };
        done.Controls.Add(finishBtn);
    }

    void StartInstall()
    {
        string dir = dirBox.Text.Trim();
        try
        {
            dir = Path.GetFullPath(Environment.ExpandEnvironmentVariables(dir));
            // A folder that already has other things in it: install into an MLPTCG folder inside it.
            if (Directory.Exists(dir) && !Setup.IsInstall(dir) && Directory.GetFileSystemEntries(dir).Length > 0 &&
                !Path.GetFileName(dir).Equals("MLPTCG", StringComparison.OrdinalIgnoreCase))
                dir = Path.Combine(dir, "MLPTCG");
            Directory.CreateDirectory(dir);
            string probe = Path.Combine(dir, ".write-test");
            File.WriteAllText(probe, "ok");
            File.Delete(probe);
        }
        catch (Exception)
        {
            MessageBox.Show(this, "Setup can't write to that folder. Pick a folder in your user profile, such as the one suggested.", "MLPTCG Setup", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            return;
        }
        if (ai.Checked)
        {
            try
            {
                long free = new DriveInfo(Path.GetPathRoot(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile))).AvailableFreeSpace;
                long need = (ai8.Checked ? 8L : 5L) * 1073741824L;
                if (free < need && MessageBox.Show(this, "The AI assistant needs about " + (need / 1073741824L) + " GB of free space on your system drive, and it has " + (free / 1073741824L) + " GB. Install anyway?",
                    "MLPTCG Setup", MessageBoxButtons.YesNo, MessageBoxIcon.Warning) != DialogResult.Yes) return;
            }
            catch { }
        }
        installDir = dir;
        options.Visible = false;
        progress.Visible = true;
        AcceptButton = null;
        working = true;
        bool wantDesktop = desktop.Checked, wantStartup = startup.Checked;
        string model = ai.Checked ? (ai8.Checked ? "qwen3:8b" : "qwen3:4b") : null;
        Thread t = new Thread(delegate() { Install(dir, wantDesktop, wantStartup, model); });
        t.IsBackground = true;
        t.Start();
    }

    void Ui(Action a) { if (IsHandleCreated) BeginInvoke(a); }
    void Step(string text, int percent)
    {
        Ui(delegate
        {
            status.Text = text;
            detail.Text = "";
            if (percent < 0) bar.Style = ProgressBarStyle.Marquee; else { bar.Style = ProgressBarStyle.Continuous; bar.Value = Math.Min(100, percent); }
        });
    }

    void Install(string dir, bool wantDesktop, bool wantStartup, string model)
    {
        string tmp = Path.Combine(Path.GetTempPath(), "mlptcg-setup-" + Guid.NewGuid().ToString("N").Substring(0, 8));
        try
        {
            Directory.CreateDirectory(tmp);
            bool upgrade = Setup.IsInstall(dir);
            Step("Looking for older versions of MLPTCG…", -1);
            List<string> older = OldVersions.Find(dir);
            if (upgrade) { Step("Closing MLPTCG…", -1); Setup.StopRunning(dir); }

            // 1. Python
            Step("Downloading Python (11 MB)…", 0);
            string pyZip = Path.Combine(tmp, "python.zip");
            Download(Setup.PythonUrl, pyZip, null);
            Step("Checking Python…", -1);
            if (Sha256(pyZip) != Setup.PythonSha256) throw new Exception("The Python download didn't match its expected checksum. Try again later.");
            string runtime = Path.Combine(dir, "runtime");
            if (Directory.Exists(runtime)) Directory.Delete(runtime, true);
            ZipFile.ExtractToDirectory(pyZip, runtime);

            // 2. MLPTCG itself, the latest version on GitHub
            Step("Finding the latest MLPTCG…", -1);
            string sha = LatestSha();
            Step("Downloading MLPTCG…", 0);
            string appZip = Path.Combine(tmp, "mlptcg.zip");
            Download("https://codeload.github.com/" + Setup.Repo + "/zip/" + (sha ?? "refs/heads/main"), appZip, null);
            Step("Unpacking…", -1);
            List<string> files = ExtractApp(appZip, dir, upgrade);
            if (sha != null)  // tell the app's updater which version is installed, so it doesn't download it again
            {
                Directory.CreateDirectory(Path.Combine(dir, ".updates"));
                Dictionary<string, object> st = new Dictionary<string, object>();
                st["installed"] = sha;
                st["files"] = files;
                st["installed_at"] = DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss");
                st["installed_by"] = "MLPTCG-Setup.exe";
                File.WriteAllText(Path.Combine(dir, ".updates", "state.json"), new JavaScriptSerializer().Serialize(st));
            }

            // Older copies elsewhere on this PC: stop them, keep their data, remove the rest.
            List<string> report = new List<string>();
            if (older.Count > 0)
            {
                Step("Removing older versions of MLPTCG…", -1);
                List<string> appNames = TopLevelNames(appZip);
                foreach (string old in older) report.Add(OldVersions.Remove(old, dir, appNames));
            }
            OldVersions.TidyShortcuts(dir);
            OldVersions.RemoveOldAppWindow();

            // 3. Settings
            if (model != null)
            {
                string cfgPath = Path.Combine(dir, "config.json");
                JavaScriptSerializer js = new JavaScriptSerializer();
                Dictionary<string, object> cfg = File.Exists(cfgPath) ? js.Deserialize<Dictionary<string, object>>(File.ReadAllText(cfgPath)) : new Dictionary<string, object>();
                cfg["setup_ai"] = model;
                cfg["model"] = model;
                File.WriteAllText(cfgPath, js.Serialize(cfg));
            }

            // 4. Shortcuts
            Step("Adding shortcuts…", -1);
            string vbs = Path.Combine(dir, "MLPTCG.vbs");
            string desc = "MLPTCG: My Little Pony TCG deck builder and simulator";
            Setup.Shortcut(Path.Combine(Setup.StartMenuDir(), "MLPTCG.lnk"), vbs, "app", dir, desc);
            string desk = Path.Combine(Setup.DesktopDir(), "MLPTCG.lnk");
            if (wantDesktop) Setup.Shortcut(desk, vbs, "app", dir, desc); else if (!upgrade) Setup.DeleteQuietly(desk);
            string boot = Path.Combine(Setup.StartupDir(), "MLPTCG (background).lnk");
            if (wantStartup) Setup.Shortcut(boot, vbs, "background", dir, "Starts MLPTCG's server in the background"); else Setup.DeleteQuietly(boot);

            // 5. Installed apps entry and uninstaller
            string me = Application.ExecutablePath, un = Path.Combine(dir, Setup.UninstallerName);
            if (!me.Equals(un, StringComparison.OrdinalIgnoreCase)) File.Copy(me, un, true);
            using (RegistryKey k = Registry.CurrentUser.CreateSubKey(Setup.UninstallKey))
            {
                k.SetValue("DisplayName", "MLPTCG");
                k.SetValue("DisplayVersion", sha != null ? sha.Substring(0, 7) : "latest");
                k.SetValue("Publisher", "MLPTCG (fan-made)");
                k.SetValue("DisplayIcon", Path.Combine(dir, "web", "icons", "app.ico"));
                k.SetValue("InstallLocation", dir);
                k.SetValue("UninstallString", "\"" + un + "\" /uninstall");
                k.SetValue("URLInfoAbout", "https://github.com/" + Setup.Repo);
                k.SetValue("NoModify", 1, RegistryValueKind.DWord);
                k.SetValue("NoRepair", 1, RegistryValueKind.DWord);
                k.SetValue("EstimatedSize", 60000, RegistryValueKind.DWord);
            }

            working = false;
            string msg = "Open it any time from the Start Menu" + (wantDesktop ? " or the Desktop" : "") + ". It updates itself, and you can sign in with the same account as on the website and your phone.";
            if (model != null) msg += "\n\nThe AI assistant starts downloading when MLPTCG opens; the app shows its progress. Keep MLPTCG open until it finishes.";
            msg += "\n\nIf Windows asks whether to let Python through the firewall, allow it on private networks so phones on your Wi-Fi can connect.";
            if (report.Count > 0) msg += "\n\nOlder versions found on this PC:\n" + string.Join("\n", report.ToArray());
            Result = report;
            Ui(delegate { progress.Visible = false; done.Visible = true; doneText.Text = msg; AcceptButton = finishBtn; });
        }
        catch (Exception ex)
        {
            working = false;
            string m = ex.Message;
            if (ex is WebException) m = "Couldn't download: " + ex.Message + " Check your internet connection and try again.";
            error = m;
            Ui(delegate
            {
                MessageBox.Show(this, "Setup didn't finish.\n\n" + m, "MLPTCG Setup", MessageBoxButtons.OK, MessageBoxIcon.Error);
                progress.Visible = false;
                options.Visible = true;
                AcceptButton = installBtn;
            });
        }
        finally
        {
            try { Directory.Delete(tmp, true); } catch { }
        }
    }

    static string LatestSha()
    {
        try
        {
            HttpWebRequest r = (HttpWebRequest)WebRequest.Create("https://api.github.com/repos/" + Setup.Repo + "/commits/main");
            r.UserAgent = "MLPTCG-Setup";
            r.Accept = "application/vnd.github.sha";
            r.Timeout = 20000;
            using (WebResponse resp = r.GetResponse())
            using (StreamReader sr = new StreamReader(resp.GetResponseStream()))
            {
                string s = sr.ReadToEnd().Trim();
                if (s.Length == 40) { foreach (char c in s) if (Uri.IsHexDigit(c) == false) return null; return s; }
            }
        }
        catch { }
        return null;
    }

    void Download(string url, string path, string expected)
    {
        HttpWebRequest r = (HttpWebRequest)WebRequest.Create(url);
        r.UserAgent = "MLPTCG-Setup";
        r.Timeout = 30000;
        r.ReadWriteTimeout = 60000;
        using (WebResponse resp = r.GetResponse())
        using (Stream src = resp.GetResponseStream())
        using (FileStream dst = File.Create(path))
        {
            long total = resp.ContentLength, got = 0, last = 0;
            byte[] buf = new byte[81920];
            int n;
            if (total <= 0) Ui(delegate { bar.Style = ProgressBarStyle.Marquee; });
            while ((n = src.Read(buf, 0, buf.Length)) > 0)
            {
                dst.Write(buf, 0, n);
                got += n;
                if (got - last > 262144 || got == total)
                {
                    last = got;
                    long g = got;
                    Ui(delegate
                    {
                        detail.Text = (g / 1048576.0).ToString("0.0") + " MB" + (total > 0 ? " of " + (total / 1048576.0).ToString("0.0") + " MB" : "");
                        if (total > 0) { bar.Style = ProgressBarStyle.Continuous; bar.Value = (int)Math.Min(100, g * 100 / total); }
                    });
                }
            }
        }
    }

    static string Sha256(string path)
    {
        using (SHA256 h = SHA256.Create())
        using (FileStream f = File.OpenRead(path))
        {
            StringBuilder sb = new StringBuilder();
            foreach (byte b in h.ComputeHash(f)) sb.Append(b.ToString("x2"));
            return sb.ToString();
        }
    }

    // The top-level files and folders in the GitHub ZIP ("mlptcg-<sha>/server/..." -> "server").
    static List<string> TopLevelNames(string zipPath)
    {
        List<string> names = new List<string>();
        using (ZipArchive z = ZipFile.OpenRead(zipPath))
        {
            foreach (ZipArchiveEntry e in z.Entries)
            {
                string[] parts = e.FullName.Split('/');
                if (parts.Length < 2 || parts[1].Length == 0) continue;
                if (!names.Contains(parts[1])) names.Add(parts[1]);
            }
        }
        return names;
    }

    // Unpacks the GitHub ZIP ("mlptcg-<sha>/...") into dir. Never touches your data or settings (db/, config.json),
    // and skips the phone-app project, which a PC doesn't need. Returns the files written, for the updater.
    // On a reinstall (clean), the program files already there are cleared out first, so nothing an older version left
    // behind (renamed or deleted files) stays around; your data, settings and the private Python stay.
    static List<string> ExtractApp(string zipPath, string dir, bool clean)
    {
        List<string> files = new List<string>();
        string root = Path.GetFullPath(dir).TrimEnd('\\') + "\\";
        using (ZipArchive z = ZipFile.OpenRead(zipPath))
        {
            int count = 0;
            foreach (ZipArchiveEntry e in z.Entries) if (!e.FullName.EndsWith("/")) count++;
            if (count < 10) throw new Exception("The MLPTCG download looks incomplete. Try again later.");
            if (clean) OldVersions.ClearProgramFiles(dir, TopLevelNames(zipPath), true);
            foreach (ZipArchiveEntry e in z.Entries)
            {
                int slash = e.FullName.IndexOf('/');
                if (slash < 0) continue;
                string name = e.FullName.Substring(slash + 1);
                if (name.Length == 0 || name.EndsWith("/")) continue;
                if (name.StartsWith("db/") || name == "config.json" || name.StartsWith("mobile/") || name.StartsWith("site/") || name.StartsWith("runtime/")) continue;
                string dest = Path.GetFullPath(Path.Combine(dir, name.Replace('/', '\\')));
                if (!dest.StartsWith(root, StringComparison.OrdinalIgnoreCase)) continue;  // no paths outside the folder
                Directory.CreateDirectory(Path.GetDirectoryName(dest));
                e.ExtractToFile(dest, true);
                files.Add(name);
            }
        }
        return files;
    }
}

// Older copies of MLPTCG on this PC. Copies can come from this installer (any folder), from a ZIP download that was
// unpacked by hand (anywhere, often in Downloads), or from before the app was renamed ("Harmony Deck Lab", started
// with "Start Deck Lab.cmd"). They are found through the Installed-apps entry, the shortcuts that open them, servers
// that are running from them, the usual install folders, and Downloads / Desktop / Documents (two levels down).
static class OldVersions
{
    // What the app itself puts at the top of its folder, in every version so far (the new download adds its own list).
    static readonly string[] ProgramEntries = { "server", "web", "data", "cloud", "scripts", "installer", "mobile", "site",
        "MLPTCG.vbs", "Start MLPTCG.cmd", "Harmony Deck Lab.vbs", "Start Deck Lab.cmd", "launch.ps1", "README.md",
        ".gitignore", ".gitattributes", "__pycache__" };
    // Your data and settings: never deleted here (they move to the new install instead).
    static readonly string[] DataEntries = { "db", "config.json" };

    static string Full(string d) { return Path.GetFullPath(d).TrimEnd('\\'); }
    static bool Same(string a, string b) { return string.Equals(Full(a), Full(b), StringComparison.OrdinalIgnoreCase); }
    static bool Inside(string child, string parent) { return Full(child).StartsWith(Full(parent) + "\\", StringComparison.OrdinalIgnoreCase); }
    static bool HasEntries(string d) { try { return Directory.Exists(d) && Directory.GetFileSystemEntries(d).Length > 0; } catch { return false; } }
    static bool IsData(string name)
    {
        foreach (string d in DataEntries) if (name.Equals(d, StringComparison.OrdinalIgnoreCase)) return true;
        return name.StartsWith("config.json.", StringComparison.OrdinalIgnoreCase);  // config.json.broken-..., backups
    }

    static List<string> TestRoots()
    {
        List<string> r = new List<string>();
        foreach (string d in (Environment.GetEnvironmentVariable("MLPTCG_SETUP_TEST_SEARCH") ?? "").Split(';'))
            if (d.Trim().Length > 0) r.Add(Full(d.Trim()));
        return r;
    }

    // Folders that hold a lot more than MLPTCG: a copy unpacked straight into one of these is left alone.
    static bool IsPersonalFolder(string d)
    {
        string home = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
        string[] big = { home, Path.Combine(home, "Downloads"), Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory),
            Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments), Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs") };
        foreach (string b in big) if (b.Length > 0 && Same(d, b)) return true;
        return Full(d).Length <= 3;  // a drive, such as C:\
    }

    static void Add(List<string> found, string dir, string target)
    {
        try
        {
            if (string.IsNullOrEmpty(dir) || !Directory.Exists(dir) || !Setup.IsInstall(dir)) return;
            if (Same(dir, target) || Inside(dir, target) || IsPersonalFolder(dir)) return;
            if (Setup.Test) { bool ok = false; foreach (string r in TestRoots()) if (Same(dir, r) || Inside(dir, r)) ok = true; if (!ok) return; }
            foreach (string f in found) if (Same(f, dir)) return;
            found.Add(Full(dir));
        }
        catch { }
    }

    // The folder of the app a command line or shortcut points at, if it names a launcher or the server.
    static List<string> DirsIn(string text)
    {
        List<string> dirs = new List<string>();
        if (string.IsNullOrEmpty(text)) return dirs;
        List<string> marks = new List<string>(Setup.Launchers);
        marks.Add("server\\app.py");
        marks.Add("launch.ps1");
        foreach (string m in marks)
        {
            int i = text.IndexOf("\\" + m, StringComparison.OrdinalIgnoreCase);
            if (i < 0) continue;
            int start = text.LastIndexOf('"', i) + 1;
            if (start == 0) { int sp = text.LastIndexOf(' ', i); start = sp + 1; }
            if (i > start) dirs.Add(text.Substring(start, i - start));
        }
        return dirs;
    }

    static List<string> ShortcutFolders()
    {
        List<string> dirs = new List<string>();
        dirs.Add(Setup.StartMenuDir());
        dirs.Add(Setup.DesktopDir());
        dirs.Add(Setup.StartupDir());
        try { foreach (string sub in Directory.GetDirectories(Setup.StartMenuDir())) dirs.Add(sub); } catch { }  // one folder down, e.g. Start Menu\Programs\MLPTCG
        return dirs;
    }

    // Every .lnk that opens some copy of MLPTCG: path -> the text it runs (program, arguments, start folder).
    static Dictionary<string, string> AppShortcuts()
    {
        Dictionary<string, string> links = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        dynamic sh;
        try { sh = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell")); } catch { return links; }
        foreach (string folder in ShortcutFolders())
        {
            string[] files;
            try { files = Directory.GetFiles(folder, "*.lnk"); } catch { continue; }
            foreach (string f in files)
            {
                try
                {
                    dynamic l = sh.CreateShortcut(f);
                    string text = "\"" + (string)l.TargetPath + "\" " + (string)l.Arguments;
                    if (DirsIn(text).Count > 0) links[f] = text;
                }
                catch { }
            }
        }
        return links;
    }

    public static List<string> Find(string target)
    {
        List<string> found = new List<string>();
        // 1. Installed apps (an install in another folder than the one chosen now)
        try
        {
            using (RegistryKey k = Registry.CurrentUser.OpenSubKey(Setup.UninstallKey))
                if (k != null) Add(found, k.GetValue("InstallLocation") as string, target);
        }
        catch { }
        // 2. Shortcuts in the Start Menu, on the Desktop and in Startup
        foreach (string text in AppShortcuts().Values) foreach (string d in DirsIn(text)) Add(found, d, target);
        // 3. Servers running now
        foreach (KeyValuePair<int, string> p in Setup.PythonProcesses()) foreach (string d in DirsIn(p.Value)) Add(found, d, target);
        // 4. The usual places: install folders, and where downloads get unpacked (two levels down)
        List<string> places = new List<string>();
        if (Setup.Test) places.AddRange(TestRoots());
        else
        {
            string programs = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs");
            foreach (string n in new string[] { "MLPTCG", "Harmony Deck Lab", "HarmonyDeckLab" }) Add(found, Path.Combine(programs, n), target);
            string home = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
            places.Add(Path.Combine(home, "Downloads"));
            places.Add(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory));
            places.Add(Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments));
        }
        foreach (string place in places)
        {
            try
            {
                foreach (string d1 in Directory.GetDirectories(place))
                {
                    Add(found, d1, target);
                    try { foreach (string d2 in Directory.GetDirectories(d1)) Add(found, d2, target); } catch { }
                }
            }
            catch { }
        }
        return found;
    }

    // Deletes the app's own files at the top of dir: the known names plus what the new download contains. Data and
    // settings always stay; keepRuntime keeps the private Python (a reinstall in place has just put a fresh one there).
    public static void ClearProgramFiles(string dir, List<string> appNames, bool keepRuntime)
    {
        if (Directory.Exists(Path.Combine(dir, ".git"))) return;  // a developer's copy: hands off
        if (IsPersonalFolder(dir)) return;  // unpacked straight into Documents or the like: its "data" may not be ours
        List<string> names = new List<string>(ProgramEntries);
        names.AddRange(appNames);
        if (!keepRuntime) { names.Add("runtime"); names.Add(".updates"); names.Add("server.log"); names.Add("setup.log"); names.Add(Setup.UninstallerName); }
        foreach (string entry in Directory.GetFileSystemEntries(dir))
        {
            string name = Path.GetFileName(entry);
            if (IsData(name)) continue;
            bool app = false;
            foreach (string n in names) if (name.Equals(n, StringComparison.OrdinalIgnoreCase)) app = true;
            if (!app) continue;
            try { if (Directory.Exists(entry)) Directory.Delete(entry, true); else File.Delete(entry); } catch { }
        }
    }

    static void MoveDir(string from, string to)
    {
        try { Directory.Move(from, to); return; } catch { }
        Directory.CreateDirectory(to);  // another drive: copy, then delete
        foreach (string f in Directory.GetFiles(from, "*", SearchOption.AllDirectories))
        {
            string dest = Path.Combine(to, f.Substring(from.Length + 1));
            Directory.CreateDirectory(Path.GetDirectoryName(dest));
            File.Copy(f, dest, true);
        }
        Directory.Delete(from, true);
    }

    // Removes one older copy. Returns a line for the summary.
    public static string Remove(string dir, string target, List<string> appNames)
    {
        try
        {
            if (Directory.Exists(Path.Combine(dir, ".git"))) return "• Left " + dir + " as it is: it's a developer copy (git).";
            Setup.StopRunning(dir);
            // Your data moves to the new install, unless it already has its own.
            bool moved = false, kept = false;
            string oldDb = Path.Combine(dir, "db"), newDb = Path.Combine(target, "db");
            bool oldHasData = false;
            try { foreach (string f in Directory.GetFiles(oldDb)) if (!Path.GetFileName(f).StartsWith(".")) oldHasData = true; } catch { }
            if (oldHasData)
            {
                bool newHasData = false;
                try { foreach (string f in Directory.GetFiles(newDb)) if (!Path.GetFileName(f).StartsWith(".")) newHasData = true; } catch { }
                if (!newHasData)
                {
                    try { if (Directory.Exists(newDb)) Directory.Delete(newDb, true); MoveDir(oldDb, newDb); moved = true; } catch { kept = true; }
                }
                else kept = true;
            }
            string oldCfg = Path.Combine(dir, "config.json"), newCfg = Path.Combine(target, "config.json");
            if (File.Exists(oldCfg))
            {
                if (!File.Exists(newCfg)) { try { File.Move(oldCfg, newCfg); moved = true; } catch { kept = true; } }
                else kept = true;
            }
            ClearProgramFiles(dir, appNames, false);
            // Whatever is left is data (a db folder that couldn't move, settings backups) or not the app's.
            bool gone = false;
            if (!kept)
            {
                foreach (string e in Directory.GetFileSystemEntries(dir))
                {
                    string n = Path.GetFileName(e);
                    if (IsData(n) && n != "config.json" && n != "db") { try { File.Delete(e); } catch { } }  // old settings backups
                    else if (n.Equals("db", StringComparison.OrdinalIgnoreCase) && !HasEntries(e)) { try { Directory.Delete(e, true); } catch { } }
                    else if (n.Equals("db", StringComparison.OrdinalIgnoreCase))
                    {
                        // only placeholders left (such as .gitkeep)
                        bool real = false;
                        foreach (string f in Directory.GetFiles(e, "*", SearchOption.AllDirectories)) if (!Path.GetFileName(f).StartsWith(".")) real = true;
                        if (!real) { try { Directory.Delete(e, true); } catch { } }
                    }
                }
                try { if (!HasEntries(dir)) { Directory.Delete(dir, false); gone = true; } } catch { }
            }
            // Its Installed-apps entry, if it was the registered install (the new one replaces it later).
            string line = "• Removed the copy in " + dir;
            if (moved) line += " (its decks and settings moved to the new install)";
            if (kept) line += ". Its old local data is still there, because the new install already has its own";
            else if (!gone) line += ". Some files in that folder aren't MLPTCG's, so they were left";
            return line + ".";
        }
        catch (Exception ex) { return "• Couldn't fully remove " + dir + ": " + ex.Message; }
    }

    // Shortcuts that open a copy that's gone (or isn't the new install) are deleted; the installer then adds its own.
    // Shortcuts to a developer copy (git) stay.
    public static void TidyShortcuts(string target)
    {
        foreach (KeyValuePair<string, string> l in AppShortcuts())
        {
            bool current = false;
            foreach (string d in DirsIn(l.Value))
                if (Directory.Exists(d) && (Same(d, target) || Directory.Exists(Path.Combine(d, ".git")))) current = true;  // developer copies keep theirs
            if (!current) Setup.DeleteQuietly(l.Key);
        }
    }

    // The app window's browser profile from before the rename (see launch.ps1).
    public static void RemoveOldAppWindow()
    {
        if (Setup.Test) return;
        try { Directory.Delete(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "HarmonyDeckLab"), true); } catch { }
    }
}

static class Uninstaller
{
    // "Uninstall MLPTCG.exe /uninstall" (from Installed apps) copies itself to the temp folder and runs from there,
    // because a program can't delete the folder it is running from.
    public static int Run(string[] args)
    {
        string me = Application.ExecutablePath;
        bool silent = Array.Exists(args, a => a.Equals("/silent", StringComparison.OrdinalIgnoreCase));  // no questions; keeps old local data
        if (args.Length >= 3 && args[2] == "/fromtemp")
        {
            string dir = args[1];
            Remove(dir, silent);
            // Delete this temporary copy once it has exited.
            ProcessStartInfo del = new ProcessStartInfo("cmd.exe", "/c ping 127.0.0.1 -n 3 >nul & del /q \"" + me + "\"");
            del.WindowStyle = ProcessWindowStyle.Hidden;
            del.CreateNoWindow = true;
            try { Process.Start(del); } catch { }
            return 0;
        }
        string installDir = Path.GetDirectoryName(me);
        if (!Setup.IsInstall(installDir))
        {
            if (!silent) MessageBox.Show("This doesn't look like an MLPTCG folder, so nothing was removed.", "MLPTCG", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            return 1;
        }
        if (!silent && MessageBox.Show("Remove MLPTCG from this PC?\n\nYour online account, decks and collection stay safe online.", "Uninstall MLPTCG",
            MessageBoxButtons.YesNo, MessageBoxIcon.Question) != DialogResult.Yes) return 0;
        string copy = Path.Combine(Path.GetTempPath(), "mlptcg-uninstall-" + Guid.NewGuid().ToString("N").Substring(0, 8) + ".exe");
        File.Copy(me, copy, true);
        Process.Start(copy, "/uninstall \"" + installDir + "\" /fromtemp" + (silent ? " /silent" : ""));
        return 0;
    }

    static void Remove(string dir, bool silent)
    {
        if (!Setup.IsInstall(dir)) return;
        Thread.Sleep(1000);
        Setup.StopRunning(dir);
        bool keepData = silent;
        if (!silent && Directory.Exists(Path.Combine(dir, "db")) && Directory.GetFiles(Path.Combine(dir, "db")).Length > 0)
            keepData = MessageBox.Show("Keep this PC's old local data (the db folder from before online accounts, and your settings)?\n\nChoose No to delete everything.",
                "Uninstall MLPTCG", MessageBoxButtons.YesNo, MessageBoxIcon.Question) == DialogResult.Yes;

        foreach (string lnk in new string[] {
            Path.Combine(Setup.StartMenuDir(), "MLPTCG.lnk"), Path.Combine(Setup.DesktopDir(), "MLPTCG.lnk"),
            Path.Combine(Setup.StartupDir(), "MLPTCG (background).lnk") })
            Setup.DeleteQuietly(lnk);

        foreach (string entry in Directory.GetFileSystemEntries(dir))
        {
            string name = Path.GetFileName(entry);
            if (keepData && (name.Equals("db", StringComparison.OrdinalIgnoreCase) || name.Equals("config.json", StringComparison.OrdinalIgnoreCase))) continue;
            try { if (Directory.Exists(entry)) Directory.Delete(entry, true); else File.Delete(entry); } catch { }
        }
        if (!keepData) { try { Directory.Delete(dir, false); } catch { } }
        // The app window's browser profile (see launch.ps1).
        try { Directory.Delete(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "MLPTCG", "AppWindow"), true); } catch { }
        try { Registry.CurrentUser.DeleteSubKeyTree(Setup.UninstallKey, false); } catch { }
        if (!silent) MessageBox.Show("MLPTCG was removed." + (keepData ? "\n\nYour old local data is still in " + dir + "." : "") +
            "\n\nIf you added the AI assistant, Ollama is a separate program: remove it from Installed apps if you like.",
            "MLPTCG", MessageBoxButtons.OK, MessageBoxIcon.Information);
    }
}
