using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Automation;
using RichTextBox = System.Windows.Forms.RichTextBox;
using RichTextBoxStreamType = System.Windows.Forms.RichTextBoxStreamType;

using Json = System.Collections.Generic.Dictionary<string, object>;

sealed class Observer : IDisposable {
    sealed class Node {
        public AutomationElement Element;
        public Node Parent;
        public string Token;
        public Json Data;
        public readonly List<Node> Children = new List<Node>();
        public object Snapshot() {
            var data = new Json(Data);
            data["children"] = Children.Select(node => node.Snapshot()).ToArray();
            return data;
        }
    }

    sealed class Change {
        public AutomationElement Element;
        public bool Structure, Focus, Parent;
        public long At = Stopwatch.GetTimestamp();
    }

    readonly Win32.OwnedProcess owned;
    readonly string app, file;
    readonly bool screenshotOnly;
    readonly object gate = new object();
    readonly ConcurrentQueue<Change> changes = new ConcurrentQueue<Change>();
    readonly List<double> latencies = new List<double>();
    readonly List<double> fullReads = new List<double>();
    readonly Dictionary<string, Node> nodes = new Dictionary<string, Node>();
    readonly Stopwatch uptime = Stopwatch.StartNew();
    readonly AutomationFocusChangedEventHandler focusHandler;
    readonly StructureChangedEventHandler structureHandler;
    readonly AutomationPropertyChangedEventHandler propertyHandler;
    readonly AutomationEventHandler textHandler;
    readonly System.Threading.Timer timer;
    AutomationElement subscribed;
    IntPtr primary, window;
    bool requestedInitialFocus;
    Node root, focused;
    string title;
    int revision, windowSerial;
    int maxNodes = 360;
    bool disposed;

    static readonly AutomationProperty[] Properties = {
        AutomationElement.NameProperty, AutomationElement.IsOffscreenProperty, AutomationElement.IsEnabledProperty,
        AutomationElement.BoundingRectangleProperty, AutomationElement.HasKeyboardFocusProperty,
        ValuePatternIdentifiers.ValueProperty, TogglePatternIdentifiers.ToggleStateProperty,
        RangeValuePatternIdentifiers.ValueProperty, ExpandCollapsePatternIdentifiers.ExpandCollapseStateProperty,
        SelectionItemPatternIdentifiers.IsSelectedProperty, ScrollPatternIdentifiers.VerticalScrollPercentProperty
    };

    public Observer(Win32.OwnedProcess owned, string app, string file, bool screenshotOnly) {
        this.owned = owned;
        this.app = app;
        this.file = file;
        this.screenshotOnly = screenshotOnly;
        focusHandler = (sender, args) => {
            if (Win32.Pid(Win32.GetForegroundWindow()) == owned.Pid)
                Enqueue(sender as AutomationElement, false, true);
        };
        structureHandler = (sender, args) => Enqueue(sender as AutomationElement, true, false,
            args.StructureChangeType == StructureChangeType.ChildAdded);
        propertyHandler = (sender, args) => Enqueue(sender as AutomationElement,
            args.Property == AutomationElement.IsOffscreenProperty, false);
        textHandler = (sender, args) => Enqueue(sender as AutomationElement, false, false);
        if (!screenshotOnly) Automation.AddAutomationFocusChangedEventHandler(focusHandler);
        timer = new System.Threading.Timer(_ => {
            lock (gate) {
                if (disposed || changes.IsEmpty) return;
                try { Refresh(); }
                catch (Exception error) { if (!(Transient(error) || error is InvalidOperationException)) throw; }
            }
        }, null, 12, 12);
    }

    static bool Transient(Exception error) {
        return error is ElementNotAvailableException || error is System.Runtime.InteropServices.COMException;
    }

    static double Elapsed(long start) {
        return (Stopwatch.GetTimestamp() - start) * 1000.0 / Stopwatch.Frequency;
    }

    bool Owns(IntPtr handle) {
        return handle != IntPtr.Zero && owned.Alive && Win32.Pid(handle) == owned.Pid;
    }

    bool Owns(AutomationElement element) {
        return element != null && owned.Alive && element.Current.ProcessId == owned.Pid;
    }

    void Enqueue(AutomationElement element, bool structure, bool focus, bool parent = false) {
        try {
            if (!disposed && Owns(element) && changes.Count < 512)
                changes.Enqueue(new Change { Element = element, Structure = structure, Focus = focus, Parent = parent });
        } catch (Exception error) { if (!(Transient(error))) throw; }
    }

    static string Token(AutomationElement element) { return String.Join(".", element.GetRuntimeId()); }
    static string Trim(string value, int max) { return value == null || value.Length <= max ? value : value.Substring(0, max); }
    static bool Pattern(AutomationElement element, AutomationPattern pattern, out object value) {
        return element.TryGetCurrentPattern(pattern, out value);
    }

    static Json Bounds(int x, int y, int width, int height) {
        return new Json { { "x", x }, { "y", y }, { "width", width }, { "height", height } };
    }

    Json WindowBounds() {
        Win32.Rect bounds;
        if (!Owns(window) || !Win32.GetWindowRect(window, out bounds)) throw new InvalidOperationException("The Hopper window closed.");
        return Bounds(bounds.Left, bounds.Top, bounds.Right - bounds.Left, bounds.Bottom - bounds.Top);
    }

    static int Integer(Json row, string key) { return Convert.ToInt32(row[key], CultureInfo.InvariantCulture); }

    static readonly Dictionary<string, string> Roles = new Dictionary<string, string> {
        {"Button", "button"}, {"Calendar","calendar"}, {"CheckBox","checkbox"}, {"ComboBox","combobox"},
        {"Custom","custom"}, {"DataItem","row"}, {"Document","document"}, {"Edit","edit"},
        {"Group","group"}, {"Header","heading"}, {"HeaderItem","heading"}, {"Hyperlink","link"},
        {"Image","image"}, {"List","list"}, {"ListItem","option"}, {"Menu","menu"}, {"MenuBar","menubar"},
        {"MenuItem","menuitem"}, {"Pane","pane"}, {"ProgressBar","status"}, {"RadioButton","radio"},
        {"ScrollBar","scrollbar"}, {"Separator","separator"}, {"Slider","slider"}, {"Spinner","spinbutton"},
        {"StatusBar","status"}, {"Tab","tabs"}, {"TabItem","tab"}, {"Text","text"}, {"TitleBar","titlebar"},
        {"ToolBar","toolbar"}, {"Tree","tree"}, {"TreeItem","treeitem"}, {"Window","window"}
    };

    static readonly string[] BlockedLabels = {
        "File", "Open", "Save as", "New", "Print", "Print preview", "Send", "Share", "Help", "About",
        "Recent", "Options", "Settings", "Browse", "Exit", "Close", "Minimize", "Maximize", "Restore",
        "File tab", "Customize Quick Access Toolbar", "Picture", "Paint drawing", "Insert object",
        "Paste", "Paste special", "Get more", "Read more", "Feedback", "Open file location", "Edit with Paint 3D"
    };

    static bool Blocked(AutomationElement element) {
        var name = (element.Current.Name ?? "").Trim().TrimEnd('.', '…').Replace("&", "");
        return BlockedLabels.Any(label => name.Equals(label, StringComparison.OrdinalIgnoreCase));
    }

    static bool EditorElement(AutomationElement element) {
        return element.Current.ClassName == "Edit" || element.Current.ClassName.StartsWith("RichEdit", StringComparison.OrdinalIgnoreCase);
    }

    Json Read(AutomationElement element, string token) {
        var info = element.Current;
        object pattern, value = null;
        var actions = new List<string>();
        var states = new List<string>();
        var rawRole = info.ControlType.ProgrammaticName.Split('.').Last();
        string role;
        if (!Roles.TryGetValue(rawRole, out role)) role = rawRole.ToLowerInvariant();
        var row = new Json {
            { "token", token }, { "role", role }, { "name", Trim(info.Name, 200) },
            { "automationId", info.AutomationId }, { "offscreen", info.IsOffscreen }, { "disabled", !info.IsEnabled },
            { "password", info.IsPassword }, { "hidden", Blocked(element) }, { "states", states }, { "actions", actions }
        };
        if (info.IsPassword || (bool)row["hidden"]) return row;
        var box = info.BoundingRectangle;
        if (!box.IsEmpty && box.Width > 0 && box.Height > 0 && box.Width < 32768 && box.Height < 32768) {
            row["bounds"] = Bounds((int)Math.Floor(box.X), (int)Math.Floor(box.Y), (int)Math.Ceiling(box.Width), (int)Math.Ceiling(box.Height));
        }
        if (info.HasKeyboardFocus) states.Add("focused");
        if (Pattern(element, InvokePattern.Pattern, out pattern)) actions.Add("click");
        if ((role == "edit" || role == "document" || role == "combobox" || role == "spinbutton" || role == "text") &&
                Pattern(element, ValuePattern.Pattern, out pattern)) {
            var property = ((ValuePattern)pattern).Current;
            value = property.Value;
            if (!property.IsReadOnly && (role == "edit" || role == "document" || role == "combobox")) actions.Add("fill");
        } else if (Pattern(element, TextPattern.Pattern, out pattern) && (role == "edit" || role == "document")) {
            value = ((TextPattern)pattern).DocumentRange.GetText(8192);
            if (EditorElement(element)) actions.Add("fill");
        }
        if (Pattern(element, RangeValuePattern.Pattern, out pattern)) {
            var range = ((RangeValuePattern)pattern).Current;
            value = range.Value;
            if (!range.IsReadOnly) actions.Add("set");
        }
        if (Pattern(element, TogglePattern.Pattern, out pattern)) {
            actions.Add("check");
            var toggle = ((TogglePattern)pattern).Current.ToggleState;
            if (toggle == ToggleState.On) states.Add("checked");
            if (toggle == ToggleState.Indeterminate) states.Add("mixed");
        }
        if (Pattern(element, ExpandCollapsePattern.Pattern, out pattern)) {
            var state = ((ExpandCollapsePattern)pattern).Current.ExpandCollapseState;
            if (state != ExpandCollapseState.LeafNode) {
                states.Add(state == ExpandCollapseState.Collapsed ? "collapsed" : "expanded");
                actions.Add(state == ExpandCollapseState.Collapsed ? "expand" : "collapse");
            }
        }
        if (Pattern(element, SelectionItemPattern.Pattern, out pattern)) {
            actions.Add("choose");
            if (((SelectionItemPattern)pattern).Current.IsSelected) states.Add("selected");
        }
        if (Pattern(element, ScrollPattern.Pattern, out pattern)) {
            var scroll = ((ScrollPattern)pattern).Current;
            if (scroll.VerticallyScrollable) actions.Add("scroll");
            if (scroll.VerticallyScrollable) row["scroll"] = scroll.VerticalScrollPercent;
        }
        if (actions.Count == 0 && (role == "button" || role == "menuitem")) actions.Add("click");
        if (value is string) {
            var text = NormalizeText((string)value);
            // The RichEdit text pattern includes the final paragraph marker.
            if (app == "wordpad" && EditorElement(element) && text.EndsWith("\n"))
                text = text.Substring(0, text.Length - 1);
            value = Trim(text, 8192);
        }
        if (value != null) row["value"] = value;
        if (app == "paint" && (info.ClassName == "MSPaintView" || info.ClassName == "AfxFrameOrView140u" ||
                ((role == "pane" || role == "custom") && info.Name == "Canvas"))) row["opaque"] = true;
        return row;
    }

    Node Walk(AutomationElement element, Node parent, int depth) {
        if (nodes.Count >= maxNodes || depth > 18 || !Owns(element)) return null;
        var token = Token(element);
        if (nodes.ContainsKey(token)) return null;
        var node = new Node { Element = element, Parent = parent, Token = token, Data = Read(element, token) };
        nodes.Add(token, node);
        if (node.Data["hidden"] is bool && (bool)node.Data["hidden"]) return node;
        if (((List<string>)node.Data["states"]).Contains("focused")) focused = node;
        for (var child = TreeWalker.ControlViewWalker.GetFirstChild(element); child != null && nodes.Count < maxNodes;
            child = TreeWalker.ControlViewWalker.GetNextSibling(child)) {
            try {
                var row = Walk(child, node, depth + 1);
                if (row != null) node.Children.Add(row);
            } catch (Exception error) { if (!(Transient(error))) throw; }
        }
        return node;
    }

    void Forget(Node node) {
        foreach (var child in node.Children) Forget(child);
        if (node == focused) focused = null;
        nodes.Remove(node.Token);
    }

    bool Reread(Node node) {
        var data = Read(node.Element, node.Token);
        if (JsonRows.Serialize(data) == JsonRows.Serialize(node.Data)) return false;
        node.Data = data;
        return true;
    }

    void ResetSubscription() {
        if (subscribed == null) return;
        try { Automation.RemoveStructureChangedEventHandler(subscribed, structureHandler); }
        catch (Exception error) { if (!(Transient(error))) throw; }
        try { Automation.RemoveAutomationPropertyChangedEventHandler(subscribed, propertyHandler); }
        catch (Exception error) { if (!(Transient(error))) throw; }
        try { Automation.RemoveAutomationEventHandler(TextPattern.TextChangedEvent, subscribed, textHandler); }
        catch (Exception error) { if (!Transient(error)) throw; }
        subscribed = null;
    }

    IntPtr FindWindow() {
        if (!Owns(primary)) {
            primary = IntPtr.Zero;
            Win32.EnumWindows((handle, state) => {
                if (!Owns(handle) || !Win32.IsWindowVisible(handle)) return true;
                primary = handle;
                return false;
            }, IntPtr.Zero);
        }
        if (!requestedInitialFocus && Owns(primary)) {
            requestedInitialFocus = true;
            Win32.SetForegroundWindow(primary);
        }
        var active = Win32.GetForegroundWindow();
        var popup = Owns(active) && active != primary ? active : Win32.GetWindow(primary, 6);
        if (popup != primary && Owns(popup) && Win32.IsWindowVisible(popup)) {
            var selected = AutomationElement.FromHandle(popup);
            if (Owns(selected) && app == "paint" && (selected.Current.Name == "Resize and Skew" ||
                    selected.Current.Name == "Attributes" || selected.Current.Name == "Image Properties")) return popup;
            throw new InvalidOperationException("Close the unexpected Hopper dialog: " + (Owns(selected) ? Trim(selected.Current.Name, 72) : "unknown title"));
        }
        if (primary == IntPtr.Zero || Win32.IsIconic(primary)) throw new InvalidOperationException("The launched process has no visible owned window.");
        return primary;
    }

    void Refresh(bool forceTree = false) {
        var current = FindWindow();
        var tree = !screenshotOnly || forceTree;
        if (current != window || tree && root == null) {
            var before = Stopwatch.GetTimestamp();
            ResetSubscription();
            nodes.Clear();
            focused = null;
            if (window != current) {
                window = current;
                windowSerial++;
            }
            var element = AutomationElement.FromHandle(window);
            if (!Owns(element)) throw new InvalidOperationException("UI Automation did not attribute the window to the launched process.");
            title = element.Current.Name;
            root = tree ? Walk(element, null, 0) : null;
            if (tree && !screenshotOnly) {
                subscribed = element;
                Automation.AddStructureChangedEventHandler(element, TreeScope.Subtree, structureHandler);
                Automation.AddAutomationPropertyChangedEventHandler(element, TreeScope.Subtree, propertyHandler, Properties);
                Automation.AddAutomationEventHandler(TextPattern.TextChangedEvent, element, TreeScope.Subtree, textHandler);
            }
            if (tree) fullReads.Add(Elapsed(before));
            revision++;
        }
        Change change;
        var batch = new Dictionary<string, Change>();
        while (changes.TryDequeue(out change)) {
            try {
                var target = change.Parent ? TreeWalker.ControlViewWalker.GetParent(change.Element) : change.Element;
                if (!Owns(target)) continue;
                var token = Token(target);
                if (change.Structure) {
                    for (var depth = 0; depth < 12 && !nodes.ContainsKey(token); depth++) {
                        target = TreeWalker.ControlViewWalker.GetParent(target);
                        if (!Owns(target)) break;
                        token = Token(target);
                    }
                }
                if (!nodes.ContainsKey(token)) continue;
                Change prior;
                if (batch.TryGetValue(token, out prior)) {
                    change.Structure |= prior.Structure;
                    change.Focus |= prior.Focus;
                    change.At = prior.At;
                }
                batch[token] = change;
            } catch (Exception error) { if (!(Transient(error))) throw; }
        }
        var changed = false;
        foreach (var entry in batch) {
            Node node;
            if (!nodes.TryGetValue(entry.Key, out node)) continue;
            try {
                if (entry.Value.Structure) {
                    var parent = node.Parent;
                    var index = parent == null ? 0 : parent.Children.IndexOf(node);
                    Forget(node);
                    var replacement = Walk(node.Element, parent, 0);
                    if (parent == null) root = replacement;
                    else if (replacement == null) parent.Children.RemoveAt(index);
                    else parent.Children[index] = replacement;
                    changed = true;
                } else changed |= Reread(node);
                if (entry.Value.Focus && node != focused) {
                    if (focused != null) changed |= Reread(focused);
                    focused = node;
                }
            } catch (Exception error) { if (!(Transient(error))) throw; }
        }
        if (changed) {
            revision++;
            if (root != null) title = Convert.ToString(root.Data["name"]);
            foreach (var entry in batch.Values) latencies.Add(Elapsed(entry.At));
            if (latencies.Count > 4096) latencies.RemoveRange(0, latencies.Count - 4096);
        }
    }

    string WindowId { get { return owned.Pid + ":" + windowSerial; } }

    static Json AsJson(object value) { return value as Json; }
    static object Get(Json row, string key) {
        object value;
        return row != null && row.TryGetValue(key, out value) ? value : null;
    }
    static string StringValue(Json row, string key) {
        return Convert.ToString(Get(row, key), CultureInfo.InvariantCulture);
    }

    void RequireWindow(Json request, bool optional = false) {
        var token = StringValue(request, "window");
        if (token != WindowId && !(optional && token.Length == 0)) throw new InvalidOperationException("Refresh the desktop view.");
    }

    Json Observe() {
        Refresh();
        return new Json { { "source", "uia" }, { "window", WindowId }, { "revision", revision }, { "app", app }, { "title", title },
            { "bounds", WindowBounds() }, { "tree", root == null ? new object[0] : new[] { root.Snapshot() } } };
    }

    Json Capture(Json request) {
        Refresh();
        RequireWindow(request, true);
        var bounds = WindowBounds();
        var region = AsJson(Get(request, "region")) ?? bounds;
        var x = Integer(region, "x");
        var y = Integer(region, "y");
        var width = Integer(region, "width");
        var height = Integer(region, "height");
        int dx = x - Integer(bounds, "x"), dy = y - Integer(bounds, "y");
        int fullWidth = Integer(bounds, "width"), fullHeight = Integer(bounds, "height");
        if (dx < 0 || dy < 0 || width <= 0 || height <= 0 || width > fullWidth - dx || height > fullHeight - dy ||
            fullWidth > 3840 || fullHeight > 2400) throw new InvalidOperationException("Choose a region inside the Hopper window.");
        using (var bitmap = new Bitmap(fullWidth, fullHeight, PixelFormat.Format32bppRgb))
        using (var graphics = Graphics.FromImage(bitmap)) {
            var dc = graphics.GetHdc();
            try {
                if (!Owns(window) || !Win32.PrintWindow(window, dc, 2)) throw new InvalidOperationException("The Hopper window could not be captured.");
            } finally { graphics.ReleaseHdc(dc); }
            using (var crop = bitmap.Clone(new Rectangle(dx, dy, width, height), PixelFormat.Format32bppRgb))
            using (var stream = new MemoryStream()) {
                crop.Save(stream, ImageFormat.Png);
                return new Json { { "window", WindowId }, { "x", x }, { "y", y }, { "width", width }, { "height", height },
                    { "image", Convert.ToBase64String(stream.ToArray()) }, { "mimeType", "image/png" }, { "source", "window-capture" } };
            }
        }
    }

    static ushort Key(string key) {
        switch (key.ToLowerInvariant()) {
        case "enter": case "return": return 0x0d;
        case "esc": case "escape": return 0x1b;
        case "tab": return 0x09;
        case "backspace": return 0x08;
        case "delete": return 0x2e;
        case "home": return 0x24;
        case "end": return 0x23;
        case "left": return 0x25;
        case "up": return 0x26;
        case "right": return 0x27;
        case "down": return 0x28;
        case "a": return 0x41;
        case "s": return 0x53;
        default: throw new InvalidOperationException("Choose an editor or navigation key.");
        }
    }

    void CheckPointer(int x, int y) {
        Win32.RequireForeground(window, owned.Pid);
        Win32.RequirePointerTarget(window, owned.Pid, x, y);
        var target = AutomationElement.FromPoint(new System.Windows.Point(x, y));
        for (var depth = 0; depth < 24 && target != null && Owns(target); depth++) {
            if (Blocked(target)) throw new InvalidOperationException("That command is outside the benchmark window scope.");
            if (target.Current.NativeWindowHandle == window.ToInt64()) return;
            target = TreeWalker.ControlViewWalker.GetParent(target);
        }
        throw new InvalidOperationException("Choose a point inside the Hopper window.");
    }

    static bool Matches(Json row, Json expectation) {
        if (row == null || expectation == null) return false;
        if (Get(expectation, "value") != null && StringValue(row, "value") != StringValue(expectation, "value")) return false;
        if (Get(expectation, "text") != null && StringValue(row, "value").IndexOf(StringValue(expectation, "text"), StringComparison.OrdinalIgnoreCase) < 0) return false;
        if (Get(expectation, "state") != null && !((List<string>)row["states"]).Contains(StringValue(expectation, "state"))) return false;
        return expectation.Keys.Any(key => key != "token");
    }

    static string NormalizeText(string text) { return text.Replace("\r\n", "\n").Replace("\r", "\n"); }

    string HashFile() {
        if (file == null || !File.Exists(file)) return null;
        try {
            using (var input = new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
            using (var hash = SHA256.Create()) return Convert.ToBase64String(hash.ComputeHash(input));
        } catch (IOException error) {
            var code = error.HResult & 0xffff;
            if (code != 32 && code != 33) throw;
            return null;
        }
    }

    bool SaveBackground() {
        return app == "notepad" && Win32.SaveFromMenu(window, owned.Pid) ||
            app == "wordpad" && Win32.SaveMfcDocument(window, owned.Pid);
    }

    void GuardPattern() {
        // Legacy WPF/MSAA client proxies can synthesize a focus hotkey.
        // Apply the same ownership check before handing an action to a proxy.
        Win32.RequireForeground(window, owned.Pid);
    }

    string Dispatch(AutomationElement element, Json request) {
        object pattern;
        var op = StringValue(request, "op");
        var value = StringValue(request, "value");
        if (element != null) {
            if (!Owns(element) || element.Current.IsOffscreen || !element.Current.IsEnabled ||
                element.Current.IsPassword || Blocked(element)) throw new InvalidOperationException("This control is unavailable.");
            if (op == "click" && Pattern(element, InvokePattern.Pattern, out pattern)) {
                if (file != null && window == primary && element.Current.Name == "Save" &&
                    !Win32.IsForeground(window, owned.Pid) && SaveBackground()) return "win32-menu-save";
                GuardPattern();
                ((InvokePattern)pattern).Invoke();
                return "uia-invoke";
            }
            if (op == "fill" && !(EditorElement(element) &&
                    (app == "wordpad" || !Win32.IsForeground(window, owned.Pid))) &&
                    Pattern(element, ValuePattern.Pattern, out pattern)) {
                GuardPattern();
                ((ValuePattern)pattern).SetValue(value);
                return "uia-value";
            }
            if (op == "set" && Pattern(element, RangeValuePattern.Pattern, out pattern)) {
                GuardPattern();
                ((RangeValuePattern)pattern).SetValue(Convert.ToDouble(Get(request, "value"), CultureInfo.InvariantCulture));
                return "uia-range-value";
            }
            if (op == "check" && Pattern(element, TogglePattern.Pattern, out pattern)) {
                var toggle = (TogglePattern)pattern;
                var desired = Get(request, "value");
                if (desired != null && !(desired is bool)) throw new InvalidOperationException("Use a boolean checkbox value.");
                if (desired == null || (toggle.Current.ToggleState == ToggleState.On) != (bool)desired) {
                    GuardPattern();
                    toggle.Toggle();
                }
                return "uia-toggle";
            }
            if ((op == "expand" || op == "collapse") && Pattern(element, ExpandCollapsePattern.Pattern, out pattern)) {
                var expand = (ExpandCollapsePattern)pattern;
                GuardPattern();
                if (op == "expand") expand.Expand();
                else expand.Collapse();
                return "uia-expand-collapse";
            }
            if (op == "choose" && Pattern(element, SelectionItemPattern.Pattern, out pattern)) {
                GuardPattern();
                ((SelectionItemPattern)pattern).Select();
                return "uia-selection-item";
            }
            if (op == "scroll" && Pattern(element, ScrollPattern.Pattern, out pattern)) {
                var amount = Convert.ToDouble(Get(request, "dy"), CultureInfo.InvariantCulture);
                GuardPattern();
                ((ScrollPattern)pattern).Scroll(ScrollAmount.NoAmount, amount > 0 ? ScrollAmount.LargeIncrement : ScrollAmount.LargeDecrement);
                return "uia-scroll";
            }
            if (op == "fill" && EditorElement(element)) {
                var edit = new IntPtr(element.Current.NativeWindowHandle);
                Win32.ReplaceEditorText(edit, owned.Pid, NormalizeText(value).Replace("\n", "\r\n"));
                return "win32-edit-message";
            }
            if (op == "click" || op == "scroll") {
                var position = element.Current.BoundingRectangle;
                if (position.IsEmpty) throw new InvalidOperationException("This control has no clickable bounds.");
                var x = (int)(position.X + position.Width / 2);
                var y = (int)(position.Y + position.Height / 2);
                CheckPointer(x, y);
                Win32.Pointer(window, owned.Pid, x, y, op == "scroll" ? Wheel(request) : 0);
                return "input-pointer";
            }
            throw new InvalidOperationException("This control does not expose that action.");
        }
        if ((op == "click" || op == "scroll") && AsJson(Get(request, "at")) != null) {
            var point = AsJson(Get(request, "at"));
            var x = Integer(point, "x");
            var y = Integer(point, "y");
            CheckPointer(x, y);
            Win32.Pointer(window, owned.Pid, x, y, op == "scroll" ? Wheel(request) : 0);
            return "input-pointer";
        }
        if (op == "type") {
            Win32.RequireForeground(window, owned.Pid);
            var target = AutomationElement.FocusedElement;
            if (!Owns(target) || target.Current.IsPassword || target.Current.ControlType != ControlType.Edit &&
                    target.Current.ControlType != ControlType.Document)
                throw new InvalidOperationException("Focus an editable control inside the Hopper window.");
            Win32.Text(window, owned.Pid, value);
            return "input-type";
        }
        if (op == "press") {
            var key = StringValue(request, "key").ToLowerInvariant();
            var ctrl = key == "ctrl+a" || key == "ctrl+s" || key == "ctrl+home" || key == "ctrl+end";
            if (key == "ctrl+s") {
                if (file == null || window != primary) throw new InvalidOperationException("Save is available for the open benchmark file.");
                if (!screenshotOnly && (!Win32.IsForeground(window, owned.Pid) || app == "notepad") &&
                    SaveBackground()) return "win32-menu-save";
                if (!screenshotOnly) {
                    var save = nodes.Values.FirstOrDefault(node => Owns(node.Element) &&
                        StringValue(node.Data, "name") == "Save" && StringValue(node.Data, "role") == "button");
                    if (save != null && Pattern(save.Element, InvokePattern.Pattern, out pattern)) {
                        GuardPattern();
                        ((InvokePattern)pattern).Invoke();
                        return "uia-invoke-save";
                    }
                }
            }
            Win32.Keyboard(window, owned.Pid, Key(ctrl ? key.Substring(5) : key), ctrl);
            return "input-key";
        }
        throw new InvalidOperationException("Choose an available desktop action.");
    }

    static int Wheel(Json request) { return Convert.ToDouble(Get(request, "dy"), CultureInfo.InvariantCulture) > 0 ? -120 : 120; }

    Json Act(Json request) {
        var start = Stopwatch.GetTimestamp();
        Refresh();
        RequireWindow(request);
        if (Get(request, "revision") != null && Convert.ToInt64(Get(request, "revision"), CultureInfo.InvariantCulture) != revision)
            throw new InvalidOperationException("The window changed after the visual control was located.");
        var token = StringValue(request, "token");
        Node node = null;
        if (token.Length > 0 && !nodes.TryGetValue(token, out node)) throw new InvalidOperationException("This control is no longer visible.");
        var originalWindow = window;
        var op = StringValue(request, "op");
        var requestedValue = StringValue(request, "value");
        if ((op == "fill" || op == "type") && (Get(request, "value") as string == null || requestedValue.Length > 2048 ||
            requestedValue.Any(c => Char.IsControl(c) && c != '\n' && c != '\r')))
            throw new InvalidOperationException("Provide plain text within 2048 characters.");
        var expectation = AsJson(Get(request, "expect"));
        if (expectation != null && StringValue(expectation, "token").Length == 0)
            throw new InvalidOperationException("Choose a numbered control to verify.");
        Node expected = null;
        if (expectation != null && !nodes.TryGetValue(StringValue(expectation, "token"), out expected))
            throw new InvalidOperationException("The expected control is unavailable.");
        var before = node == null ? null : Read(node.Element, node.Token);
        var beforeExpected = expected == null ? null : Read(expected.Element, expected.Token);
        var saving = (op == "press" && StringValue(request, "key").ToLowerInvariant() == "ctrl+s") ||
            (op == "click" && node != null && StringValue(before, "name").Equals("Save", StringComparison.OrdinalIgnoreCase));
        if (saving && file == null) throw new InvalidOperationException("Save is available for the open benchmark file.");
        var beforeFile = saving ? HashFile() : null;
        var method = Dispatch(node == null ? null : node.Element, request);
        var verified = false;
        object proof = null;
        var canVerify = node != null || expected != null || saving || op == "click";
        do {
            if (!canVerify) break;
            Thread.Sleep(12);
            try { Refresh(); }
            catch (Exception error) { if (!(Transient(error) || error is InvalidOperationException)) throw; break;  }
            if (window != originalWindow) {
                verified = op == "click" && expectation == null;
                proof = new Json { { "window", WindowId } };
                break;
            }
            if (saving) {
                var after = HashFile();
                verified = after != null && beforeFile != null && after != beforeFile;
                if (verified) proof = new Json { { "fileChanged", true } };
            } else if (expected != null) {
                var after = Read(expected.Element, expected.Token);
                verified = Matches(after, expectation) && !Matches(beforeExpected, expectation);
                if (verified) proof = Evidence(after);
            } else if (node != null) {
                Json after;
                try { after = Read(node.Element, node.Token); }
                catch (Exception error) { if (!(Transient(error))) throw; break;  }
                if (JsonRows.Serialize(after) != JsonRows.Serialize(node.Data)) {
                    node.Data = after;
                    revision++;
                }
                var state = (List<string>)after["states"];
                switch (op) {
                case "fill":
                    var actual = NormalizeText(StringValue(after, "value"));
                    verified = Get(after, "value") is string && actual == NormalizeText(requestedValue);
                    break;
                case "set": verified = Get(after, "value") != null && Convert.ToDouble(after["value"], CultureInfo.InvariantCulture) ==
                    Convert.ToDouble(Get(request, "value"), CultureInfo.InvariantCulture); break;
                case "check": verified = Get(request, "value") is bool ? state.Contains("checked") == (bool)Get(request, "value") :
                    JsonRows.Serialize(before["states"]) != JsonRows.Serialize(state); break;
                case "choose": verified = state.Contains("selected"); break;
                case "expand": verified = state.Contains("expanded"); break;
                case "collapse": verified = state.Contains("collapsed"); break;
                case "scroll": verified = !Object.Equals(Get(after, "scroll"), Get(before, "scroll")); break;
                case "click": verified = JsonRows.Serialize(Evidence(after)) != JsonRows.Serialize(Evidence(before)); break;
                }
                if (verified) proof = Evidence(after);
            }
        } while (!verified && (saving || expected != null || node != null) && Elapsed(start) < 420);
        return new Json { { "verified", verified }, { "dispatched", true }, { "method", method }, { "proof", proof },
            { "fallback", method.StartsWith("input-") }, { "providerFallback", method.StartsWith("win32-") }, { "window", WindowId }, { "revision", revision }, { "actMs", Elapsed(start) } };
    }

    static Json Evidence(Json row) {
        return new Json { { "label", Get(row, "name") }, { "value", Get(row, "value") },
            { "state", Get(row, "states") }, { "scroll", Get(row, "scroll") } };
    }

    Json Metrics() {
        using (var process = Process.GetCurrentProcess())
            return new Json { { "eventToViewMs", latencies.ToArray() }, { "fullReads", fullReads.ToArray() },
                { "cpuMs", process.TotalProcessorTime.TotalMilliseconds }, { "rssKiB", process.WorkingSet64 / 1024 },
                { "peakRssKiB", process.PeakWorkingSet64 / 1024 }, { "uptimeMs", uptime.Elapsed.TotalMilliseconds },
                { "ownedForeground", Win32.GetForegroundWindow() == window && Owns(window) } };
    }

    Json Check() {
        if (app == "calculator") {
            Refresh();
            var element = AutomationElement.FromHandle(window);
            var result = element.FindFirst(TreeScope.Descendants, new PropertyCondition(AutomationElement.AutomationIdProperty, "CalculatorResults"));
            if (!Owns(result)) throw new InvalidOperationException("Calculator did not expose an owned display.");
            return new Json { { "display", result.Current.Name } };
        }
        if (file == null) throw new InvalidOperationException("No benchmark fixture is open.");
        if (app == "paint") {
            using (var bitmap = new Bitmap(file)) {
                var white = bitmap.Width <= 1024 && bitmap.Height <= 1024;
                for (int y = 0; white && y < bitmap.Height; y++)
                    for (int x = 0; x < bitmap.Width; x++)
                        if (bitmap.GetPixel(x, y).ToArgb() != Color.White.ToArgb()) { white = false; break; }
                return new Json { { "width", bitmap.Width }, { "height", bitmap.Height }, { "color", white ? "#ffffff" : "mixed" } };
            }
        }
        return new Json { { "text", NormalizeText(app == "wordpad" ? ReadRichText(file) : File.ReadAllText(file)) } };
    }

    static string ReadRichText(string file) {
        string text = null;
        Exception failure = null;
        var worker = new Thread(() => {
            try {
                using (var reader = new RichTextBox()) {
                    reader.LoadFile(file, RichTextBoxStreamType.RichText);
                    text = reader.Text;
                }
            } catch (Exception error) { failure = error; }
        });
        worker.IsBackground = true;
        worker.SetApartmentState(ApartmentState.STA);
        worker.Start();
        if (!worker.Join(3000)) throw new InvalidOperationException("The RTF checker did not read the saved document.");
        if (failure != null) throw failure;
        return text;
    }

    public Json Call(string method, Json request) {
        lock (gate) {
            switch (method) {
            case "observe": return Observe();
            case "act": return Act(request);
            case "screenshot": return Capture(request);
            case "metrics": return Metrics();
            case "check": return Check();
            default: throw new InvalidOperationException("Unknown desktop method.");
            }
        }
    }

    public void Dispose() {
        lock (gate) {
            disposed = true;
            timer.Dispose();
            ResetSubscription();
            if (!screenshotOnly) Automation.RemoveAutomationFocusChangedEventHandler(focusHandler);
            if (Owns(primary)) Win32.PostMessage(primary, 0x10, IntPtr.Zero, IntPtr.Zero);
        }
    }
}

static class JsonRows {
    public static JavaScriptSerializer Open() {
        return new JavaScriptSerializer { MaxJsonLength = 24 * 1024 * 1024, RecursionLimit = 80 };
    }
    public static string Serialize(object value) { return Open().Serialize(value); }
}

static class Program {
    static string AppPath(string app, string calculator) {
        var windows = Environment.GetFolderPath(Environment.SpecialFolder.Windows);
        var files = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
        switch (app) {
        case "notepad": return Path.Combine(windows, "System32", "notepad.exe");
        case "wordpad": return Path.Combine(files, "Windows NT", "Accessories", "wordpad.exe");
        case "paint": return Path.Combine(windows, "System32", "mspaint.exe");
        case "calculator":
            var root = Path.Combine(files, "WindowsApps") + "\\Microsoft.WindowsCalculator_";
            if (calculator != null && calculator.StartsWith(root, StringComparison.OrdinalIgnoreCase) &&
                Path.GetFileName(calculator) == "CalculatorApp.exe") return calculator;
            throw new InvalidOperationException("No directly launchable Calculator package was found.");
        default: throw new InvalidOperationException("Choose Notepad, WordPad, Paint or Calculator.");
        }
    }

    static string Fixture(string directory, string app, Json config) {
        if (config == null) return null;
        if (app == "paint") {
            const string name = "task.png";
            var file = Path.Combine(directory, name);
            using (var bitmap = new Bitmap((int)config["width"], (int)config["height"], PixelFormat.Format24bppRgb)) {
                using (var graphics = Graphics.FromImage(bitmap)) graphics.Clear(Color.White);
                bitmap.Save(file, ImageFormat.Png);
            }
            return file;
        }
        if (app != "notepad" && app != "wordpad") return null;
        var path = Path.Combine(directory, app == "wordpad" ? "task.rtf" : "task.txt");
        var text = (string)config["text"];
        if (app == "wordpad") {
            var rtf = new StringBuilder(@"{\rtf1\ansi\uc1 ");
            foreach (char c in text) {
                if (c == '\n') rtf.Append(@"\par ");
                else if (c == '\\' || c == '{' || c == '}') rtf.Append('\\').Append(c);
                else if (c > 127) rtf.Append(@"\u").Append((short)c).Append('?');
                else rtf.Append(c);
            }
            File.WriteAllText(path, rtf.Append('}').ToString(), Encoding.ASCII);
        } else File.WriteAllText(path, text.Replace("\n", "\r\n"), new UTF8Encoding(false));
        return path;
    }

    [MTAThread]
    public static int Main(string[] args) {
        Console.OutputEncoding = new UTF8Encoding(false);
        Console.InputEncoding = new UTF8Encoding(false);
        try {
            Win32.SetProcessDPIAware();
            var serializer = JsonRows.Open();
            var app = args[0];
            var directory = Path.GetFullPath(args[1]);
            if (!directory.StartsWith(@"F:\hopper-d1\", StringComparison.OrdinalIgnoreCase) || !Directory.Exists(directory) ||
                (File.GetAttributes(directory) & FileAttributes.ReparsePoint) != 0)
                throw new InvalidOperationException("Use a fresh fixture directory under F:\\hopper-d1.");
            var config = serializer.Deserialize<Json>(File.ReadAllText(Path.Combine(directory, "fixture.json")));
            var file = Fixture(directory, app, config);
            using (var process = new Win32.OwnedProcess(AppPath(app, args.Length > 3 ? args[3] : null), file, directory))
            using (var observer = new Observer(process, app, file, args[2] == "screen")) {
                string line;
                while ((line = Console.ReadLine()) != null) {
                    Json message;
                    Json response;
                    try { message = serializer.Deserialize<Json>(line); }
                    catch (ArgumentException) { continue; }
                    try { response = observer.Call((string)message["method"], message); }
                    catch (Exception error) { response = new Json { { "error", error.Message } }; }
                    response["requestId"] = message["requestId"];
                    Console.WriteLine(serializer.Serialize(response));
                }
            }
            return 0;
        } catch (Exception error) {
            Console.Error.WriteLine(error.GetType().Name + ": " + error.Message);
            return 1;
        }
    }
}
