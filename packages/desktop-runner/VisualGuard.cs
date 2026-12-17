// MIT. Luma grid and change bounding box adapted from Freefall FrameGate.swift.
// Copyright (c) 2026 Freefall contributors. See THIRD-PARTY.md.
using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Diagnostics;
using System.Threading;

public sealed class VisualGuard {
    [StructLayout(LayoutKind.Sequential)] struct Rect {public int left,top,right,bottom;}
    [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr h,out Rect rect);
    [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr h,ref Point p);
    [DllImport("user32.dll")] static extern uint GetDpiForWindow(IntPtr h);
    [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(Point p);
    [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h,int kind);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h,out Rect rect);
    [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h,uint kind);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll",EntryPoint="GetWindowLongW")] static extern int Style(IntPtr h,int index);
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h,int attr,out int v,int size);

    [DllImport("dwmapi.dll",EntryPoint="DwmGetWindowAttribute")] static extern int ReadDwmFrame(IntPtr h,int attr,out Rect v,int size);
    public static Rectangle Frame(IntPtr h){
        Rect r;
        if(ReadDwmFrame(h,9,out r,16)!=0)throw new Exception("No compositor frame");
        return Rectangle.FromLTRB(r.left,r.top,r.right,r.bottom);
    }
    // Cua's screen output guard, restricted to an exact monitor and no overlay exceptions.
    public static bool ScreenOwner(IntPtr h,Rectangle target){
        Rect r;
        int cloak;
        if(GetForegroundWindow()!=h||GetAncestor(h,2)!=h||!IsWindowVisible(h)||IsIconic(h)||
           (Style(h,-20)&0x80020)!=0||!GetWindowRect(h,out r)||
           Rectangle.FromLTRB(r.left,r.top,r.right,r.bottom)!=target||
           DwmGetWindowAttribute(h,14,out cloak,4)!=0||cloak!=0)return false;
        int count=0;
        foreach(var screen in System.Windows.Forms.Screen.AllScreens)if(screen.Bounds==target)count++;
        if(count!=1)return false;
        int budget=512;
        for(IntPtr other=GetWindow(h,3);other!=IntPtr.Zero;other=GetWindow(other,3)){
            if(--budget<0)return false;
            if(!IsWindowVisible(other)||IsIconic(other))continue;
            if(DwmGetWindowAttribute(other,14,out cloak,4)==0&&cloak!=0)continue;
            if(!GetWindowRect(other,out r)||target.IntersectsWith(Rectangle.FromLTRB(r.left,r.top,r.right,r.bottom)))return false;
        }
        return true;
    }

    const int Cols=256,Rows=160;
    readonly IntPtr hwnd;
    readonly byte[] pixels,grid;
    readonly Rectangle bounds,client;
    readonly uint dpi;
    readonly string source;
    readonly Stopwatch age=Stopwatch.StartNew();
    public readonly bool visible,detail;
    static readonly object gate=new object();
    static VisualGuard last;
    static byte[] baseline;
    static readonly Timer expiry=new Timer(delegate(object o){
        lock(gate){if(last!=null&&last.age.ElapsedMilliseconds>=15000){last=null;baseline=null;}}
    },null,Timeout.Infinite,Timeout.Infinite);
    public static void Reset(){lock(gate){last=null;baseline=null;expiry.Change(Timeout.Infinite,Timeout.Infinite);}}
    public VisualGuard(IntPtr window,Bitmap bmp,int left,int top,string kind){
        hwnd=window;dpi=GetDpiForWindow(window);source=kind;
        int w=bmp.Width,h=bmp.Height;
        bounds=new Rectangle(left,top,w,h);
        Rect r;var origin=new Point(0,0);
        if(dpi==0||!GetClientRect(hwnd,out r)||!ClientToScreen(hwnd,ref origin))throw new Exception("client");
        client=Rectangle.Intersect(new Rectangle(0,0,w,h),new Rectangle(origin.X-left,origin.Y-top,r.right,r.bottom));
        if(client.Width<2||client.Height<2||w*(long)h>12000000)throw new Exception("client");
        pixels=new byte[w*h*4];
        var data=bmp.LockBits(new Rectangle(0,0,w,h),ImageLockMode.ReadOnly,PixelFormat.Format32bppRgb);
        try{
            for(int y=0;y<h;y++)Marshal.Copy(IntPtr.Add(data.Scan0,y*data.Stride),pixels,y*w*4,w*4);
        }finally{bmp.UnlockBits(data);}
        int lo=255,hi=0,lit=0;
        grid=new byte[Cols*Rows];
        for(int y=0;y<Rows;y++){
            int row=client.Top+(y*client.Height+client.Height/2)/Rows;
            for(int x=0;x<Cols;x++){
                int col=client.Left+(x*client.Width+client.Width/2)/Cols;
                int k=(row*w+col)*4;
                int luma=(pixels[k]*29+pixels[k+1]*150+pixels[k+2]*77)>>8;
                grid[y*Cols+x]=(byte)luma;
                // DWM may compose a bright rim inside the reported client rect.
                if(col>=client.Left+4&&col<client.Right-4&&row>=client.Top+4&&row<client.Bottom-4){
                    if(luma>8)lit++;
                    lo=Math.Min(lo,luma);hi=Math.Max(hi,luma);
                }
            }
        }
        visible=lit>=32;detail=hi-lo>=18;
    }
    bool Same(VisualGuard other){
        return other!=null&&hwnd==other.hwnd&&dpi==other.dpi&&source==other.source&&bounds==other.bounds&&client==other.client;
    }
    public int[] Remember(){
        lock(gate){
            int minX=Cols,minY=Rows,maxX=-1,maxY=-1;
            if(!Same(last)||baseline==null){minX=minY=0;maxX=Cols-1;maxY=Rows-1;}
            else for(int i=0;i<grid.Length;i++){
                if(Math.Abs(grid[i]-baseline[i])<=6)continue;
                int x=i%Cols,y=i/Cols;
                minX=Math.Min(x,minX);maxX=Math.Max(x,maxX);minY=Math.Min(y,minY);maxY=Math.Max(y,maxY);
            }
            last=this;expiry.Change(15100,Timeout.Infinite);
            // Drift accumulates relative to the last reported change, never a heartbeat.
            if(maxX<0)return new int[0];
            baseline=grid;
            int l=minX*client.Width/Cols,t=minY*client.Height/Rows;
            return new int[]{client.X+l,client.Y+t,(maxX+1)*client.Width/Cols-l,(maxY+1)*client.Height/Rows-t};
        }
    }
    public static VisualGuard Take(){lock(gate){var frame=last;last=null;baseline=null;return frame;}}
    // Full-resolution RGB comparison, independent of the observation grid.
    public bool Allows(VisualGuard old,int screenX,int screenY){
        int x=screenX-bounds.X,y=screenY-bounds.Y;
        if(!Same(old)||!visible||!detail||!old.detail||old.age.ElapsedMilliseconds>15000||
           !client.Contains(x,y)||GetForegroundWindow()!=hwnd||
           GetAncestor(WindowFromPoint(new Point(screenX,screenY)),2)!=hwnd)return false;
        int radius=Math.Max(40,Math.Min(client.Width,client.Height)/8);
        int l=client.Right,t=client.Bottom,r=-1,b=-1,lo=255,hi=0;
        for(int j=client.Top;j<client.Bottom;j++){
            for(int i=client.Left;i<client.Right;i++){
                int k=(j*bounds.Width+i)*4;
                bool near=Math.Abs(x-i)<=radius&&Math.Abs(y-j)<=radius;
                if(near){int a=(pixels[k]+pixels[k+1]+pixels[k+2])/3;lo=Math.Min(lo,a);hi=Math.Max(hi,a);}
                if(pixels[k]==old.pixels[k]&&pixels[k+1]==old.pixels[k+1]&&pixels[k+2]==old.pixels[k+2])continue;
                if(near)return false;
                l=Math.Min(l,i);t=Math.Min(t,j);r=Math.Max(r,i);b=Math.Max(b,j);
                if((r-l+1)*(long)(b-t+1)*50>client.Width*(long)client.Height)return false;
            }
        }
        return (r<0||hi-lo>=18)&&old.age.ElapsedMilliseconds<=15000;
    }
}
