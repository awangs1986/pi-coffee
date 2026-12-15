# Loaded by the local interactive picker and the fixed desktop driver.
Add-Type -AssemblyName System.Windows.Forms,System.Drawing
Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public class CoffeeWindow {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32.dll")] public static extern bool IsWindowEnabled(IntPtr window);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr window);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr window, out int pid);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr window, out Bounds rect);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr window, IntPtr target, uint flags);
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr context);
  [DllImport("user32.dll")] public static extern IntPtr OpenInputDesktop(int flags,bool inherit,uint access);
  [DllImport("user32.dll")] public static extern bool CloseDesktop(IntPtr desktop);
  [DllImport("user32.dll",CharSet=CharSet.Unicode)] public static extern bool GetUserObjectInformation(IntPtr obj,int index,StringBuilder name,int size,out int needed);
  [DllImport("user32.dll")] public static extern bool RegisterHotKey(IntPtr hwnd,int id,uint flags,uint vk);
  [DllImport("user32.dll")] public static extern bool UnregisterHotKey(IntPtr hwnd,int id);
  [DllImport("user32.dll")] private static extern bool ScreenToClient(IntPtr hwnd,ref Point p);
  [DllImport("user32.dll")] private static extern IntPtr WindowFromPoint(Point p);
  [DllImport("user32.dll")] private static extern IntPtr GetAncestor(IntPtr hwnd,uint flag);
  [DllImport("user32.dll")] private static extern bool PostMessage(IntPtr hwnd,uint message,IntPtr w,IntPtr l);
  public struct Bounds {public int left,top,right,bottom;}
  private struct Point {public int x,y;}
  public static bool ActiveDesktop(){
    IntPtr d=OpenInputDesktop(0,false,1);
    if(d==IntPtr.Zero)return false;
    try {var name=new StringBuilder(128); int n;
      return GetUserObjectInformation(d,2,name,256,out n) && name.ToString()=="Default";
    } finally {CloseDesktop(d);}
  }
  public static bool Click(IntPtr hwnd,int x,int y) {
    if(GetForegroundWindow()!=hwnd || !ActiveDesktop())return false;
    Point p=new Point{x=x,y=y};
    IntPtr target=WindowFromPoint(p);
    int first,second;
    GetWindowThreadProcessId(hwnd,out first);
    GetWindowThreadProcessId(target,out second);
    if(first==0 || first!=second || GetAncestor(target,2)!=hwnd || !ScreenToClient(target,ref p))return false;
    if(p.x<0||p.y<0||p.x>32767||p.y>32767)return false;
    IntPtr l=new IntPtr((p.y<<16)|p.x);
    if(!PostMessage(target,0x0201,new IntPtr(1),l))return false;
    return PostMessage(target,0x0202,IntPtr.Zero,l);
  }
}
'@
[void][CoffeeWindow]::SetProcessDpiAwarenessContext([IntPtr](-4))
function Get-WindowIdentity([IntPtr]$Handle) {
  [int]$ownerId=0
  [void][CoffeeWindow]::GetWindowThreadProcessId($Handle,[ref]$ownerId)
  if ($ownerId -lt 1) { throw 'The selected window was closed' }
  if (![CoffeeWindow]::IsWindowVisible($Handle)) { throw 'The selected window is not visible' }
  if (![CoffeeWindow]::ActiveDesktop()) { throw 'The interactive desktop is locked or unavailable' }
  $owner=Get-Process -Id $ownerId
  if ($owner.SessionId -ne [Diagnostics.Process]::GetCurrentProcess().SessionId) {throw 'Not this desktop'}
  "$Handle/$ownerId/$($owner.StartTime.ToFileTimeUtc())/$($owner.SessionId)"
}
