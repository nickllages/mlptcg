"""Builds installer/MLPTCG-Setup.exe from installer/MLPTCGSetup.cs with the C# compiler that ships with Windows
(.NET Framework 4), so nothing needs installing. scripts/build_site.py runs this and puts the result on the website.

    python scripts/build_installer.py          build if the source changed
    python scripts/build_installer.py --force  always rebuild
"""
import os
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC_DIR = os.path.join(ROOT, "installer")
SRC = os.path.join(SRC_DIR, "MLPTCGSetup.cs")
OUT = os.path.join(SRC_DIR, "MLPTCG-Setup.exe")
CSC = os.path.join(os.environ.get("WINDIR", r"C:\Windows"), "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe")
REFS = ["System.dll", "System.Core.dll", "System.Drawing.dll", "System.Windows.Forms.dll", "System.IO.Compression.dll",
        "System.IO.Compression.FileSystem.dll", "System.Web.Extensions.dll", "Microsoft.CSharp.dll", "Microsoft.VisualBasic.dll", "System.Management.dll"]


def build(force=False):
    inputs = [SRC, os.path.join(SRC_DIR, "app.manifest"), os.path.join(ROOT, "web", "icons", "app.ico"), __file__]
    if not force and os.path.exists(OUT) and os.path.getmtime(OUT) >= max(os.path.getmtime(p) for p in inputs):
        return OUT
    if not os.path.exists(CSC):
        raise SystemExit("The C# compiler from .NET Framework 4 wasn't found at " + CSC + " (it comes with Windows).")
    cmd = [CSC, "/nologo", "/target:winexe", "/optimize+", "/platform:anycpu", "/out:" + OUT,
           "/win32icon:" + os.path.join(ROOT, "web", "icons", "app.ico"), "/win32manifest:" + os.path.join(SRC_DIR, "app.manifest")]
    cmd += ["/reference:" + r for r in REFS] + [SRC]
    r = subprocess.run(cmd, capture_output=True, text=True)
    if r.returncode:
        raise SystemExit("Building the installer failed:\n" + r.stdout + r.stderr)
    print(f"Built {OUT} ({os.path.getsize(OUT) / 1024:.0f} KB)")
    return OUT


if __name__ == "__main__":
    build("--force" in sys.argv)
