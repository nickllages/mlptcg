// MLPTCG-Setup.exe: a small Windows installer that downloads everything it needs.
//
// It installs for the current Windows user only (no administrator prompt) into %LOCALAPPDATA%\Programs\MLPTCG:
//   1. a private copy of Python (the official "embeddable" package from python.org, checked against a fixed SHA-256),
//   2. the latest MLPTCG from GitHub (the same code the app's own updater installs later),
//   3. Start Menu / Desktop shortcuts, optionally a "start when Windows starts" shortcut,
//   4. an entry in Windows' Installed apps with an uninstaller.
// The optional AI assistant is installed by MLPTCG itself on first start (server/ai_setup.py), with a progress bar.
//
// Build with the C# compiler that ships with Windows (no downloads): python scripts/build_installer.py
//
// Silent install (no window):  MLPTCG-Setup.exe /silent [/dir=PATH] [/desktop=0] [/startup=1] [/ai=qwen3:8b|qwen3:4b]
// Exit code 0 on success. Setting MLPTCG_SETUP_TEST=1 puts shortcuts in %TEMP%\mlptcg-setup-test and uses a separate
// Installed-apps entry, so a test install doesn't touch the real ones.
// Written for C# 5 (the compiler in .NET Framework 4), so no string interpolation or ?. operators.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Security.Cryptography;
using System.Text;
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

    public static bool IsInstall(string dir)
    {
        return File.Exists(Path.Combine(dir, "MLPTCG.vbs")) && File.Exists(Path.Combine(dir, "server", "app.py"));
    }

    // Stops MLPTCG's server if it runs from this folder, so its files can be replaced or removed.
    public static void StopRunning(string dir)
    {
        string runtime = Path.Combine(dir, "runtime").ToLowerInvariant();
        foreach (string name in new string[] { "pythonw", "python" })
        {
            foreach (Process p in Process.GetProcessesByName(name))
            {
                try
                {
                    if (p.MainModule.FileName.ToLowerInvariant().StartsWith(runtime)) { p.Kill(); p.WaitForExit(5000); }
                }
                catch { }
            }
        }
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
            List<string> files = ExtractApp(appZip, dir);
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

    // Unpacks the GitHub ZIP ("mlptcg-<sha>/...") into dir. Never touches your data or settings (db/, config.json),
    // and skips the phone-app project, which a PC doesn't need. Returns the files written, for the updater.
    static List<string> ExtractApp(string zipPath, string dir)
    {
        List<string> files = new List<string>();
        string root = Path.GetFullPath(dir).TrimEnd('\\') + "\\";
        using (ZipArchive z = ZipFile.OpenRead(zipPath))
        {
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
        if (files.Count < 10) throw new Exception("The MLPTCG download looks incomplete. Try again later.");
        return files;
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
