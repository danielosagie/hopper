using System;
using System.ComponentModel;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

static class Win32 {
    [StructLayout(LayoutKind.Sequential)] public struct Rect { public int Left, Top, Right, Bottom; }
    [StructLayout(LayoutKind.Sequential)] public struct Point { public int X, Y; }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct Startup {
        public int Size;
        public string Reserved, Desktop, Title;
        public int X, Y, Width, Height, XCount, YCount, Fill, Flags;
        public short Show, ReservedSize;
        public IntPtr ReservedBytes, Input, Output, Error;
    }
    [StructLayout(LayoutKind.Sequential)] struct ProcessInfo {
        public IntPtr Handle, Thread;
        public int Pid, Tid;
    }
    [StructLayout(LayoutKind.Sequential)] struct BasicLimit {
        public long ProcessTime, JobTime;
        public int Flags;
        public UIntPtr MinWorkingSet, MaxWorkingSet;
        public int ActiveProcesses;
        public UIntPtr Affinity;
        public int Priority, Scheduling;
    }
    [StructLayout(LayoutKind.Sequential)] struct ExtendedLimit {
        public BasicLimit Basic;
        public ulong Reads, Writes, Other, ReadBytes, WriteBytes, OtherBytes;
        public UIntPtr ProcessMemory, JobMemory, ProcessPeak, JobPeak;
    }
    [StructLayout(LayoutKind.Sequential)] struct Input {
        public uint Type;
        public InputData Data;
    }
    [StructLayout(LayoutKind.Explicit)] struct InputData {
        [FieldOffset(0)] public Mouse Mouse;
        [FieldOffset(0)] public Key Key;
    }
    [StructLayout(LayoutKind.Sequential)] struct Mouse {
        public int X, Y;
        public uint Data, Flags, Time;
        public UIntPtr Extra;
    }
    [StructLayout(LayoutKind.Sequential)] struct Key {
        public ushort Code, Scan;
        public uint Flags, Time;
        public UIntPtr Extra;
    }

    public delegate bool WindowCallback(IntPtr handle, IntPtr data);
    [DllImport("user32.dll")] public static extern bool EnumWindows(WindowCallback callback, IntPtr data);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr handle);
    [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr handle, uint command);
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr handle);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr handle);
    [DllImport("user32.dll")] static extern IntPtr GetMenu(IntPtr handle);
    [DllImport("user32.dll")] static extern IntPtr GetSubMenu(IntPtr menu, int position);
    [DllImport("user32.dll")] static extern int GetMenuItemCount(IntPtr menu);
    [DllImport("user32.dll")] static extern uint GetMenuItemID(IntPtr menu, int position);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetMenuString(
        IntPtr menu, uint item, StringBuilder value, int capacity, uint flags);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr SendMessageTimeout(
        IntPtr handle, uint message, UIntPtr wparam, string text, uint flags, uint milliseconds, out UIntPtr result);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr handle, out int pid);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr handle, out Rect bounds);
    [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(Point point);
    [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr handle, uint flags);
    [DllImport("user32.dll")] static extern int GetSystemMetrics(int index);
    [DllImport("user32.dll")] static extern short GetAsyncKeyState(int code);
    [DllImport("user32.dll", SetLastError=true)] static extern uint SendInput(uint count, Input[] inputs, int size);
    [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr handle, IntPtr dc, uint flags);
    [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
    [DllImport("user32.dll", EntryPoint = "PostMessageW")] public static extern bool PostMessage(IntPtr handle, uint message, IntPtr wparam, IntPtr lparam);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern IntPtr CreateJobObject(IntPtr attributes, string name);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool SetInformationJobObject(IntPtr job, int type, ref ExtendedLimit limits, int size);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
    [DllImport("kernel32.dll", SetLastError = true)] static extern uint ResumeThread(IntPtr thread);
    [DllImport("kernel32.dll")] static extern bool TerminateProcess(IntPtr process, uint code);
    [DllImport("kernel32.dll")] static extern uint WaitForSingleObject(IntPtr handle, uint milliseconds);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool CreateProcess(
        string app, StringBuilder args, IntPtr processAttributes, IntPtr threadAttributes, bool inherit, int flags,
        IntPtr environment, string cwd, ref Startup startup, out ProcessInfo process);

    public static int Pid(IntPtr window) {
        int pid;
        GetWindowThreadProcessId(window, out pid);
        return pid;
    }

    public sealed class OwnedProcess : IDisposable {
        IntPtr job;
        IntPtr process;
        public int Pid { get; private set; }
        public bool Alive { get { return process != IntPtr.Zero && WaitForSingleObject(process, 0) == 258; } }

        public OwnedProcess(string executable, string argument, string cwd) {
            job = CreateJobObject(IntPtr.Zero, null);
            if (job == IntPtr.Zero) throw new Win32Exception();
            try {
                var limits = new ExtendedLimit();
                limits.Basic.Flags = 0x2000; // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
                if (!SetInformationJobObject(job, 9, ref limits, Marshal.SizeOf(typeof(ExtendedLimit)))) throw new Win32Exception();
                var startup = new Startup { Size = Marshal.SizeOf(typeof(Startup)) };
                var args = new StringBuilder("\"" + executable + "\"" + (argument == null ? "" : " \"" + argument + "\""));
                ProcessInfo info;
                if (!CreateProcess(executable, args, IntPtr.Zero, IntPtr.Zero, false, 4, IntPtr.Zero, cwd, ref startup, out info))
                    throw new Win32Exception();
                try {
                    process = info.Handle;
                    Pid = info.Pid;
                    if (!AssignProcessToJobObject(job, process) || ResumeThread(info.Thread) == UInt32.MaxValue) {
                        var error = new Win32Exception();
                        TerminateProcess(process, 1);
                        throw error;
                    }
                } finally { CloseHandle(info.Thread); }
            } catch { Dispose(); throw; }
        }

        public void Dispose() {
            if (job != IntPtr.Zero) CloseHandle(job);
            job = IntPtr.Zero;
            if (process != IntPtr.Zero) {
                WaitForSingleObject(process, 3000);
                CloseHandle(process);
            }
            process = IntPtr.Zero;
        }
    }

    // Window messages address a PID-checked HWND. They do not enter the
    // interactive keyboard or mouse queue.
    public static void ReplaceEditorText(IntPtr edit, int pid, string value) {
        if (edit == IntPtr.Zero || Pid(edit) != pid) throw new InvalidOperationException("The edit control is unavailable.");
        UIntPtr applied;
        if (SendMessageTimeout(edit, 0x000c, UIntPtr.Zero, value, 2, 550, out applied) == IntPtr.Zero || applied == UIntPtr.Zero)
            throw new InvalidOperationException("The editor did not accept the text.");
    }

    public static bool IsForeground(IntPtr window, int pid) {
        return GetForegroundWindow() == window && Pid(window) == pid;
    }

    public static bool SaveMfcDocument(IntPtr window, int pid) {
        const int fileSaveCommand = 0xe103;
        return Pid(window) == pid && PostMessage(window, 0x0111, new IntPtr(fileSaveCommand), IntPtr.Zero);
    }

    public static bool SaveFromMenu(IntPtr window, int pid) {
        if (Pid(window) != pid) return false;
        var menu = GetSubMenu(GetMenu(window), 0);
        for (int i = 0; i < GetMenuItemCount(menu); i++) {
            var label = new StringBuilder(96);
            GetMenuString(menu, (uint)i, label, label.Capacity, 0x400);
            if (!label.ToString().Split('\t')[0].Replace("&", "").Equals("Save", StringComparison.Ordinal)) continue;
            uint command = GetMenuItemID(menu, i);
            if (command == UInt32.MaxValue || Pid(window) != pid) return false;
            return PostMessage(window, 0x0111, new IntPtr(command), IntPtr.Zero);
        }
        return false;
    }

    public static void RequireForeground(IntPtr window, int pid) {
        if (!IsForeground(window, pid))
            throw new InvalidOperationException("Focus the Hopper window before using input.");
        foreach (var code in new[] { 0x10, 0x11, 0x12, 0x5b, 0x5c })
            if (GetAsyncKeyState(code) < 0) throw new InvalidOperationException("Release the modifier keys before using input.");
    }

    static void Inject(IntPtr window, int pid, Input[] inputs) {
        RequireForeground(window, pid);
        if (!IsForeground(window, pid))
            throw new InvalidOperationException("Focus the Hopper window before using input.");
        if (SendInput((uint)inputs.Length, inputs, Marshal.SizeOf(typeof(Input))) != inputs.Length)
            throw new Win32Exception();
    }

    static Input MouseEvent(uint flags, int x, int y, uint data = 0) {
        return new Input { Data = new InputData { Mouse = new Mouse { Flags = flags, X = x, Y = y, Data = data } } };
    }

    public static void RequirePointerTarget(IntPtr window, int pid, int x, int y) {
        var hit = WindowFromPoint(new Point { X = x, Y = y });
        if (hit == IntPtr.Zero || Pid(hit) != pid || GetAncestor(hit, 2) != window)
            throw new InvalidOperationException("That point is covered or outside the Hopper window.");
    }

    public static void Pointer(IntPtr window, int pid, int x, int y, int wheel) {
        RequirePointerTarget(window, pid, x, y);
        var virtualX = GetSystemMetrics(76);
        var virtualY = GetSystemMetrics(77);
        var width = GetSystemMetrics(78);
        var height = GetSystemMetrics(79);
        int absoluteX = (int)((x - virtualX + 0.5) * 65536 / width);
        int absoluteY = (int)((y - virtualY + 0.5) * 65536 / height);
        var move = MouseEvent(0xc001, absoluteX, absoluteY);
        Inject(window, pid, wheel == 0
            ? new[] { move, MouseEvent(2, 0, 0), MouseEvent(4, 0, 0) }
            : new[] { move, MouseEvent(0x800, 0, 0, unchecked((uint)wheel)) });
    }

    static Input KeyEvent(ushort code, ushort scan, uint flags) {
        return new Input { Type = 1, Data = new InputData { Key = new Key { Code = code, Scan = scan, Flags = flags } } };
    }

    public static void Keyboard(IntPtr window, int pid, ushort key, bool ctrl = false) {
        var down = KeyEvent(key, 0, 0);
        var up = KeyEvent(key, 0, 2);
        Inject(window, pid, ctrl
            ? new[] { KeyEvent(0x11, 0, 0), down, up, KeyEvent(0x11, 0, 2) }
            : new[] { down, up });
    }

    public static void Text(IntPtr window, int pid, string text) {
        foreach (var character in text.Replace("\r\n", "\n")) {
            if (character == '\n') Keyboard(window, pid, 0x0d);
            else Inject(window, pid, new[] { KeyEvent(0, character, 4), KeyEvent(0, character, 6) });
        }
    }
}
