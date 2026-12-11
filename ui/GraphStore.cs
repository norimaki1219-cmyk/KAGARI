using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Xml.Linq;

// One snapshot per project. The lock covers the revision check and atomic replacement.
internal sealed class GraphStore {
    readonly string file;
    public XElement Data { get; private set; }
    public GraphStore(string project) {
        file = Path.Combine(project, ".kagari", "project-graph.xml");
        Data = Read();
    }
    XElement Read() {
        if (!File.Exists(file)) return new XElement("graph", new XAttribute("version", 1), new XAttribute("revision", 0));
        var graph = XElement.Load(file);
        Validate(graph);
        return graph;
    }
    public static string Field(XElement node, string key) { return (string)node.Attribute(key) ?? ""; }
    public static void Validate(XElement graph) {
        if (graph.Name != "graph" || Field(graph,"version") != "1" || (long)graph.Attribute("revision") < 0)
            throw new InvalidDataException("グラフの形式を確認してください。");
        var nodes = graph.Elements("node").ToDictionary(n => Field(n,"id"));
        var complete = new HashSet<string>();
        foreach (var pair in nodes) {
            var node = pair.Value;
            if (pair.Key.Length == 0 || String.IsNullOrWhiteSpace(Field(node,"name")))
                throw new InvalidDataException("ノードIDと名称が必要です。");
            var path = new HashSet<string>();
            string id = pair.Key;
            while (id != "" && !complete.Contains(id)) {
                if (!path.Add(id)) throw new InvalidDataException("自分自身や子孫を親にできません。");
                if (!nodes.TryGetValue(id, out node)) throw new InvalidDataException("親ノードが見つかりません。");
                id = Field(node,"parent");
            }
            complete.UnionWith(path);
        }
    }
    public void Update(Action<XElement> change) {
        Directory.CreateDirectory(Path.GetDirectoryName(file));
        using (var guard = new FileStream(file+".lock", FileMode.OpenOrCreate, FileAccess.Write, FileShare.None)) {
            var current = Read();
            if (!XNode.DeepEquals(current, Data)) throw new IOException("他の画面で更新されました。開き直してください。");
            change(current);
            current.SetAttributeValue("revision", checked((long)current.Attribute("revision")+1));
            Validate(current);
            string temp = file+"."+Guid.NewGuid().ToString("N")+".tmp";
            try {
                current.Save(temp);
                if (File.Exists(file)) File.Replace(temp, file, file+".bak");
                else File.Move(temp,file);
                Data = current;
            } finally { if (File.Exists(temp)) File.Delete(temp); }
        }
    }
}
