// Graphics capture only. The window driver performs identity, consent and
// ownership checks before and after capture. WGC based on our DX audit fixture.
using System;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Diagnostics;
using System.IO;
using System.Windows.Forms;
using P=System.IntPtr;
using System.Collections.Generic;
using System.Runtime.InteropServices.WindowsRuntime;
using Windows.Graphics.Capture;
using Windows.Graphics.DirectX;
using Windows.Graphics.DirectX.Direct3D11;
using Windows.Graphics.Imaging;
[ComImport,Guid("3628E81B-3CAC-4C60-B7F4-23CE0E0C3356"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IWindowCapture { IntPtr CreateForWindow(IntPtr hwnd,ref Guid iid); }
public sealed class WindowCapture : IDisposable {
    [DllImport("d3d11.dll")]static extern int D3D11CreateDevice(IntPtr adapter,int kind,IntPtr soft,uint flags,IntPtr levels,uint count,uint sdk,out IntPtr device,out uint level,out IntPtr context);
    [DllImport("d3d11.dll")]static extern int CreateDirect3D11DeviceFromDXGIDevice(IntPtr dxgi,out IntPtr d3d);
    IDirect3DDevice dev;
    Direct3D11CaptureFramePool pool;
    GraphicsCaptureSession session;
    GraphicsCaptureItem item;
    public WindowCapture(P hwnd){
      try{
      if(!GraphicsCaptureSession.IsSupported())throw new Exception("WGC unavailable");
      IntPtr device,context;uint level;
      Marshal.ThrowExceptionForHR(D3D11CreateDevice(IntPtr.Zero,1,IntPtr.Zero,32,IntPtr.Zero,0,7,out device,out level,out context));
      IntPtr dxgi,d3d;
      Guid gid=new Guid("54EC77FA-1377-44E6-8C32-88FD5F44C84C");
      Marshal.ThrowExceptionForHR(Marshal.QueryInterface(device,ref gid,out dxgi));
      Marshal.ThrowExceptionForHR(CreateDirect3D11DeviceFromDXGIDevice(dxgi,out d3d));
      dev=(IDirect3DDevice)Marshal.GetObjectForIUnknown(d3d);
      Marshal.Release(d3d);Marshal.Release(dxgi);Marshal.Release(context);Marshal.Release(device);
      Guid captureGuid=new Guid("79c3f95b-31f7-4ec2-a464-632ef5d30760");
      var interop=(IWindowCapture)WindowsRuntimeMarshal.GetActivationFactory(typeof(GraphicsCaptureItem));
      var ptr=interop.CreateForWindow(hwnd,ref captureGuid);
      item=(GraphicsCaptureItem)Marshal.GetObjectForIUnknown(ptr);Marshal.Release(ptr);
      pool=Direct3D11CaptureFramePool.CreateFreeThreaded(dev,DirectXPixelFormat.B8G8R8A8UIntNormalized,2,item.Size);
      session=pool.CreateCaptureSession(item);
      session.IsCursorCaptureEnabled=false;
      session.StartCapture();
      }catch{Dispose();throw;}
    }

    public Bitmap Read(){
      var timer=Stopwatch.StartNew();
      Direct3D11CaptureFrame current=null;
      try {
        long received=0;
        while(timer.ElapsedMilliseconds<800){
          var next=pool.TryGetNextFrame();
          if(next!=null){
            if(current!=null)current.Dispose();
            else received=timer.ElapsedMilliseconds;
            current=next;
          }
          if(current!=null&&timer.ElapsedMilliseconds-received>=60)break;
          System.Threading.Thread.Sleep(4);
        }
        if(current==null||current.ContentSize.Width!=item.Size.Width||
          current.ContentSize.Height!=item.Size.Height)throw new Exception("No stable frame");
        using(var sb=SoftwareBitmap.CreateCopyFromSurfaceAsync(current.Surface).AsTask().GetAwaiter().GetResult()){
          int w=sb.PixelWidth,h=sb.PixelHeight;
          if(w!=item.Size.Width||h!=item.Size.Height||w*(long)h>12000000)throw new Exception("size");
          var raw=new byte[w*h*4];
          sb.CopyToBuffer(raw.AsBuffer());
          var handle=GCHandle.Alloc(raw,GCHandleType.Pinned);
          try{return OutputCapture.CopyRows(handle.AddrOfPinnedObject(),w*4,w,h);}finally{handle.Free();}
        }
      }finally{if(current!=null)current.Dispose();}
    }
    public static Bitmap Capture(P hwnd){using(var c=new WindowCapture(hwnd)){return c.Read();}}
    public void Dispose(){
      if(session!=null)session.Dispose();
      if(pool!=null)pool.Dispose();
      if(dev!=null)dev.Dispose();
      if(item!=null&&Marshal.IsComObject(item))Marshal.ReleaseComObject(item);
    }
}
// MIT, Copyright (c) 2026 Cua AI, Inc. Adapted from dxgi_duplication.rs
// (see THIRD-PARTY.md). Only accept a single exact, unrotated output.
public static class OutputCapture {
    [DllImport("dxgi.dll")] static extern int CreateDXGIFactory1(ref Guid iid,out P factory);
    [DllImport("d3d11.dll")]static extern int D3D11CreateDevice(P adapter,int kind,P soft,uint flags,P levels,uint count,uint sdk,out P device,out uint level,out P context);
    [StructLayout(LayoutKind.Sequential,CharSet=CharSet.Unicode)]
    struct Output {
      [MarshalAs(UnmanagedType.ByValTStr, SizeConst=32)]public string name;
      public int left,top,right,bottom,attached,rotation; public P monitor;
    }
    [StructLayout(LayoutKind.Sequential)]struct Texture {
      public uint w,h,levels,array,format,count,quality,usage,bind,cpu,misc;
    }
    [StructLayout(LayoutKind.Sequential)]struct Pixels{public P data;public int pitch,depth;}
    [StructLayout(LayoutKind.Sequential)]struct FrameInfo{
      public long presented,mouse; public uint accumulated,coalesced,masked;
      public int x,y,visible;public uint metadata,shape;
    }
    delegate int EnumItem(P self,int n,out P item);
    delegate int Description(P self,out Output desc);
    delegate int Duplicate(P self,P dev,out P dupe);
    delegate int Acquire(P self,int ms,out FrameInfo info,out P resource);
    delegate int ReleaseFrame(P self);
    delegate void Describe(P self,out Texture desc);
    delegate int Staging(P self,ref Texture desc,P initial,out P texture);
    delegate void Copy(P self,P dst,P src);
    delegate int Map(P self,P resource,int sub,int mode,int flags,out Pixels result);
    delegate void Unmap(P self,P resource,int sub);
    static T Fn<T>(P obj,int slot) where T:class{
      return (T)(object)Marshal.GetDelegateForFunctionPointer(Marshal.ReadIntPtr(Marshal.ReadIntPtr(obj),slot*P.Size),typeof(T));
    }
    static void Check(int hr){Marshal.ThrowExceptionForHR(hr);}
    static void Drop(P obj){if(obj!=P.Zero)Marshal.Release(obj);}
    static P Interface(P obj,string id){
      P result;var guid=new Guid(id);Check(Marshal.QueryInterface(obj,ref guid,out result));return result;
    }
    internal static Bitmap CopyRows(P src,int pitch,int w,int h){
      if(w<=0||h<=0||w*(long)h>12000000||pitch<4*w||src==P.Zero)throw new Exception("pixels");
      using(var tmp=new Bitmap(w,h,pitch,System.Drawing.Imaging.PixelFormat.Format32bppRgb,src)){
        return tmp.Clone(new Rectangle(0,0,w,h),System.Drawing.Imaging.PixelFormat.Format32bppRgb);
      }
    }
    public static Bitmap Capture(Rectangle target){
      var id=new Guid("770aae78-f26f-4dba-a829-253c83d1b387");
      P factory;Check(CreateDXGIFactory1(ref id,out factory));
      try{
        for(int i=0;i<32;i++){
          P adapter;if(Fn<EnumItem>(factory,12)(factory,i,out adapter)<0)break;
          try{
            for(int j=0;j<32;j++){
              P output;if(Fn<EnumItem>(adapter,7)(adapter,j,out output)<0)break;
              try{
                Output d;Check(Fn<Description>(output,7)(output,out d));
                if(d.attached!=0&&d.rotation==1&&target==Rectangle.FromLTRB(d.left,d.top,d.right,d.bottom))
                  return Read(adapter,output,target);
              }finally{Drop(output);}
            }
          }finally{Drop(adapter);}
        }
      }finally{Drop(factory);}
      throw new Exception("Output unavailable");
    }
    static Bitmap Read(P adapter,P output,Rectangle target){
      P output1=P.Zero,dev=P.Zero,ctx=P.Zero,dup=P.Zero;
      try{
        uint level;Check(D3D11CreateDevice(adapter,0,P.Zero,32,P.Zero,0,7,out dev,out level,out ctx));
        output1=Interface(output,"00cddea8-939b-4b83-a340-a685226666cc");
        Check(Fn<Duplicate>(output1,22)(output1,dev,out dup));
        var clock=Stopwatch.StartNew();
        const int budget=350;
        while(clock.ElapsedMilliseconds<budget){
          FrameInfo f;P res;
          int hr=Fn<Acquire>(dup,8)(dup,Math.Max(1,Math.Min(100,budget-(int)clock.ElapsedMilliseconds)),out f,out res);
          if(hr==unchecked((int)0x887A0027))continue;
          Check(hr);
          P tex=P.Zero,stage=P.Zero;
          try{
            if(f.masked!=0)throw new Exception("Protected");
            if(f.presented<=0||res==P.Zero)continue;
            tex=Interface(res,"6f15aaf2-d208-4e89-9ab4-489535d34f9c");
            Texture t;Fn<Describe>(tex,10)(tex,out t);
            if(t.format!=87||t.w!=target.Width||t.h!=target.Height||t.count!=1)throw new Exception("Format");
            t.usage=3;t.cpu=0x20000;t.bind=0;t.misc=0;
            Check(Fn<Staging>(dev,5)(dev,ref t,P.Zero,out stage));
            Fn<Copy>(ctx,47)(ctx,stage,tex);
            Pixels mapped;Check(Fn<Map>(ctx,14)(ctx,stage,0,1,0,out mapped));
            try{return CopyRows(mapped.data,mapped.pitch,(int)t.w,(int)t.h);}
            finally{Fn<Unmap>(ctx,15)(ctx,stage,0);}
          }finally{Drop(stage);Drop(tex);Drop(res);Fn<ReleaseFrame>(dup,14)(dup);}
        }
        throw new TimeoutException("No fresh display frame");
      }finally{Drop(dup);Drop(output1);Drop(ctx);Drop(dev);}
    }
}
