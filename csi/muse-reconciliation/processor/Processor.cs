using System;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Runtime.InteropServices;

// Run the appended Python zip application inside this process so KAGARI timeouts
// also stop the workbook writer. The executable hash covers both Python modules.
internal class Processor {
 [DllImport("kernel32", CharSet=CharSet.Unicode, SetLastError=true)]
 static extern IntPtr LoadLibraryEx(string path, IntPtr reserved, uint flags);
 [DllImport("kernel32", CharSet=CharSet.Ansi, ExactSpelling=true)]
 static extern IntPtr GetProcAddress(IntPtr module, string name);
 [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
 delegate int PythonMain(int argc, IntPtr argv);
 static int Main(string[] args){
  var assembly=Assembly.GetExecutingAssembly();
  string library;
  using(var reader=new StreamReader(assembly.GetManifestResourceStream("runtime")))library=reader.ReadToEnd().Trim();
  var module=LoadLibraryEx(library,IntPtr.Zero,0x00001100);
  if(module==IntPtr.Zero)return 71;
  var address=GetProcAddress(module,"Py_Main");
  if(address==IntPtr.Zero)return 72;
  var main=(PythonMain)Marshal.GetDelegateForFunctionPointer(address,typeof(PythonMain));
  var command=new[]{Path.Combine(Path.GetDirectoryName(library),"python.exe"),"-I","-B",assembly.Location}.Concat(args);
  var strings=command.Select(Marshal.StringToHGlobalUni).ToArray();
  var argv=Marshal.AllocHGlobal((strings.Length+1)*IntPtr.Size);
  try{
   Marshal.Copy(strings,0,argv,strings.Length);Marshal.WriteIntPtr(argv,strings.Length*IntPtr.Size,IntPtr.Zero);
   return main(strings.Length,argv);
  }finally{Marshal.FreeHGlobal(argv);foreach(var s in strings)Marshal.FreeHGlobal(s);}
 }
}
