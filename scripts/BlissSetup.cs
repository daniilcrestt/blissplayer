using System;
using System.IO;
using System.IO.Compression;
using System.Diagnostics;
using System.Reflection;
using System.Windows.Forms;
using Microsoft.Win32;

class BlissSetup {
    static readonly string Root = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "BlissDesktop");
    static readonly string Target = Path.Combine(Root, "app");
    const string Key = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\BlissDesktop";
    static string Link(Environment.SpecialFolder folder) {
        return Path.Combine(Environment.GetFolderPath(folder), "Bliss.lnk");
    }
    static void Register() {
        var exe = Path.Combine(Target, "Bliss.exe");
        dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
        foreach (var folder in new[]{Environment.SpecialFolder.Programs, Environment.SpecialFolder.DesktopDirectory}) {
            dynamic shortcut = shell.CreateShortcut(Link(folder));
            shortcut.TargetPath = exe;
            shortcut.WorkingDirectory = Target;
            shortcut.IconLocation = exe + ",0";
            shortcut.Save();
        }
        using (var key = Registry.CurrentUser.CreateSubKey(Key)) {
            key.SetValue("DisplayName", "Bliss");
            key.SetValue("DisplayVersion", FileVersionInfo.GetVersionInfo(exe).ProductVersion);
            key.SetValue("DisplayIcon", exe);
            key.SetValue("InstallLocation", Target);
            key.SetValue("UninstallString", "\"" + Path.Combine(Target,"Uninstall.exe") + "\"");
        }
    }
    static void RemoveApp(string dir) {
        if (!File.Exists(Path.Combine(dir, ".bliss-install"))) throw new IOException("Unknown application directory");
        for (int i = 0; ; i++) {
            try { Directory.Delete(dir, true); return; }
            catch (Exception e) {
                if (i >= 59 || !(e is IOException || e is UnauthorizedAccessException)) throw;
                System.Threading.Thread.Sleep(500);
            }
        }
    }
    static bool IsBlissFromRoot(Process p) {
        try {
            string path = p.MainModule.FileName;
            return path != null && path.StartsWith(Root + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase);
        } catch { return false; }
    }
    static Process[] RunningBliss() {
        return Array.FindAll(Process.GetProcessesByName("Bliss"), IsBlissFromRoot);
    }
    static void StopRunningBliss() {
        // Даём приложению завершиться самому (обновление через quitAndInstall), затем останавливаем силой:
        // иначе Directory.Move/Delete папки установки падает с «файл занят другим процессом».
        for (int i = 0; i < 20 && RunningBliss().Length > 0; i++) System.Threading.Thread.Sleep(500);
        foreach (var p in RunningBliss()) { try { p.Kill(); } catch { } }
        for (int i = 0; i < 40 && RunningBliss().Length > 0; i++) System.Threading.Thread.Sleep(250);
        if (RunningBliss().Length != 0)
            throw new IOException("Bliss ещё работает. Закройте плеер и повторите установку.");
    }
    static void MoveDir(string from, string to) {
        for (int i = 0; ; i++) {
            try { Directory.Move(from, to); return; }
            catch (Exception e) {
                if (i >= 59 || !(e is IOException || e is UnauthorizedAccessException)) throw;
                System.Threading.Thread.Sleep(500);
            }
        }
    }
    static void ExtractWithRetry(ZipArchive zip, string dest) {
        // Антивирус/индексатор может держать только что записанные файлы — повторяем каждый файл отдельно,
        // а не падаем всей распаковкой (ExtractToDirectory сдаётся на первом же локе).
        foreach (var entry in zip.Entries) {
            var path = Path.GetFullPath(Path.Combine(dest, entry.FullName));
            if (entry.FullName.Contains(":") || Path.IsPathRooted(entry.FullName) ||
                !path.StartsWith(Path.GetFullPath(dest) + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase))
                throw new InvalidDataException("Недопустимый путь пакета.");
            if (entry.FullName.EndsWith("/") || string.IsNullOrEmpty(entry.Name)) { Directory.CreateDirectory(path); continue; }
            Directory.CreateDirectory(Path.GetDirectoryName(path));
            for (int i = 0; ; i++) {
                try {
                    using (var input = entry.Open())
                    using (var output = new FileStream(path, FileMode.Create, FileAccess.Write, FileShare.None)) input.CopyTo(output);
                    break;
                } catch (Exception e) {
                    if (i >= 59 || !(e is IOException || e is UnauthorizedAccessException)) throw;
                    System.Threading.Thread.Sleep(500);
                }
            }
        }
    }
    [STAThread]
    static int Main(string[] args) {
        try {
#if PACK
            ZipFile.CreateFromDirectory(args[0], args[1], CompressionLevel.Optimal, false);
#elif REMOVE
            var self = Assembly.GetExecutingAssembly().Location;
            if (Path.GetDirectoryName(self) == Target) {
                if (MessageBox.Show("Удалить Bliss? Личные данные останутся на компьютере.", "Bliss", MessageBoxButtons.YesNo) != DialogResult.Yes) return 0;
                var copy = Path.Combine(Path.GetTempPath(), Guid.NewGuid() + ".exe");
                File.Copy(self,copy);
                Process.Start(new ProcessStartInfo(copy, "--remove") { WorkingDirectory = Path.GetTempPath() });
                return 0;
            }
            if (Array.IndexOf(args,"--remove") < 0) return 1;
            StopRunningBliss();
            RemoveApp(Target);
            foreach (var folder in new[]{Environment.SpecialFolder.Programs, Environment.SpecialFolder.DesktopDirectory}) {
                var link = Link(folder);
                dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
                if (File.Exists(link) && shell.CreateShortcut(link).TargetPath == Path.Combine(Target,"Bliss.exe")) File.Delete(link);
            }
            Registry.CurrentUser.DeleteSubKeyTree(Key,false);
#else
            // Release the inherited app directory before swapping the installation.
            Directory.CreateDirectory(Root);
            Directory.SetCurrentDirectory(Root);
            using (var updateLock = new FileStream(Path.Combine(Root, ".update.lock"),
                FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None, 1, FileOptions.DeleteOnClose)) {
            bool update = Array.IndexOf(args, "--updated") >= 0;
            string stage = Path.Combine(Root, Guid.NewGuid().ToString());
            string backup = stage + ".old";
            if (Directory.Exists(Root)) {
                foreach (var d in Directory.GetDirectories(Root)) {
                    Guid oldId;
                    if (Directory.Exists(Target) && Path.GetExtension(d)==".old" &&
                        Guid.TryParseExact(Path.GetFileNameWithoutExtension(d),"D",out oldId) &&
                        (File.GetAttributes(d) & FileAttributes.ReparsePoint)==0 &&
                        File.Exists(Path.Combine(d,".bliss-install"))) { try { Directory.Delete(d, true); } catch { } }
                }
            }
            Directory.CreateDirectory(stage);
            try {
                using (var data = Assembly.GetExecutingAssembly().GetManifestResourceStream("Bliss.zip"))
                using (var zip = new ZipArchive(data, ZipArchiveMode.Read)) ExtractWithRetry(zip, stage);
                File.WriteAllText(Path.Combine(stage,".bliss-install"), "Bliss");
                if (!update) {
                    var start = new ProcessStartInfo(Path.Combine(stage,"Bliss.exe"), "--bliss-setup") { WorkingDirectory = stage, UseShellExecute = false };
                    using (var ui = Process.Start(start)) {
                        ui.WaitForExit();
                        if (ui.ExitCode != 42) return ui.ExitCode;
                    }
                }
                StopRunningBliss();
                if (Directory.Exists(Target)) {
                    if (!File.Exists(Path.Combine(Target,".bliss-install"))) throw new IOException("Папка установки занята.");
                    MoveDir(Target, backup);
                }
                try {
                    MoveDir(stage,Target);
                    Register();
                    Process.Start(new ProcessStartInfo(Path.Combine(Target,"Bliss.exe")) { WorkingDirectory = Target });
                } catch {
                    if (Directory.Exists(Target) && !Directory.Exists(stage)) MoveDir(Target,stage);
                    if (Directory.Exists(backup)) MoveDir(backup,Target);
                    throw;
                }
                if (Directory.Exists(backup)) { try { RemoveApp(backup); } catch { } } // установка уже успешна — чистка бэкапа не должна пугать ошибкой
            } finally {
                if (Directory.Exists(stage)) Directory.Delete(stage,true);
            }
            }
#endif
            return 0;
        } catch (Exception e) {
#if PACK
            Console.Error.WriteLine(e);
#else
            MessageBox.Show(e.Message, "Bliss", MessageBoxButtons.OK, MessageBoxIcon.Error);
#endif
            return 1;
        }
    }
}
