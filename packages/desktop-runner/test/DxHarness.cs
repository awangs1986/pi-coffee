using System;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Diagnostics;
using System.IO;
using System.Windows.Forms;
using P=System.IntPtr;
using System.Collections.Generic;
// Standalone graphics test, all windows and all rendering are created here.
// No global hooks, no display mode switch, no other application's pixels.
sealed class Gpu : IDisposable {
    [StructLayout(LayoutKind.Sequential)] struct Dxgi {
        public uint w,h,num,den,format,order,scale,samples,quality,usage,buffers;
        public P window;
        public int windowed,swap,flags;
    }
    [StructLayout(LayoutKind.Sequential)] struct Params9 {
        public uint w,h,format,buffers,ms,quality,swap;
        public P window;
        public int windowed,depthStencil,depthFormat,flags,hz;
        public uint interval;
    }
    [StructLayout(LayoutKind.Sequential)] struct D4{public int a,b,c,d;}
    [StructLayout(LayoutKind.Sequential)] struct Barrier{public int kind,flags;public P resource;public uint subresource,from,to,padding;}
    [StructLayout(LayoutKind.Sequential)] struct Rgb {public float r,g,b,a;}
    [DllImport("d3d9.dll")] static extern P Direct3DCreate9(uint sdk);
    [DllImport("d3d11.dll")] static extern int D3D11CreateDeviceAndSwapChain(P adapter,int type,P soft,uint flags,P levels,uint count,uint sdk,ref Dxgi desc,out P swap,out P device,out uint level,out P context);
    [DllImport("d3d12.dll")] static extern int D3D12CreateDevice(P adapter,uint level,ref Guid iid,out P dev);
    [DllImport("dxgi.dll")] static extern int CreateDXGIFactory1(ref Guid iid,out P factory);
    delegate int Make9(P api,uint adapter,uint kind,P focus,uint flags,ref Params9 desc,out P result);
    delegate int Present9(P self,P src,P dst,P window,P region);
    delegate int Clear9(P self,int n,P rects,uint flags,uint argb,float depth,uint stencil);
    delegate int Present(P self,uint interval,uint flags);
    delegate int Buffer(P self,uint index,ref Guid iid,out P result);
    delegate int View11(P self,P target,P desc,out P view);
    delegate void Clear11(P self,P view,ref Rgb color);
    delegate int CreateDesc(P self,ref D4 desc,ref Guid iid,out P result);
    delegate int Alloc(P self,int kind,ref Guid iid,out P result);
    delegate int MakeList(P self,int node,int type,P alloc,P state,ref Guid iid,out P result);
    delegate int Swap(P self,P queue,ref Dxgi desc,out P result);
    delegate int Fence(P dev,ulong initial,int flags,ref Guid iid,out P result);
    delegate int Signal(P self,P fence,ulong v);
    delegate ulong Completed(P self);
    delegate P HeapStart(P self,out P result);
    delegate uint U32(P self,int kind);
    delegate uint Index(P self);
    delegate void View12(P self,P target,P desc,P descriptor);
    delegate int ResetList(P self,P alloc,P state);
    delegate int Simple(P self);
    delegate void Barriers(P self,int count,ref Barrier barrier);
    delegate void Clear12(P self,P handle,ref Rgb color,int rects,P regions);
    delegate void Submit(P queue,int n,ref P list);
    static T Fn<T>(P obj,int index) where T:class {
      if (obj==P.Zero)throw new Exception("Missing DX object");
      return (T)(object)Marshal.GetDelegateForFunctionPointer(Marshal.ReadIntPtr(Marshal.ReadIntPtr(obj),index*P.Size),typeof(T));
    }
    static void Check(int hr){if(hr<0)Marshal.ThrowExceptionForHR(hr);}
    readonly List<P> owned=new List<P>();
    P Keep(P item){if(item==P.Zero)throw new Exception("Null DX object");owned.Add(item);return item;}
    public void Dispose(){for(int i=owned.Count-1;i>=0;--i) Marshal.Release(owned[i]);owned.Clear();}
    P dev,chain,ctx,rt,queue,alloc,list,fence,chain3;
    P[] buffers=new P[2],descs=new P[2];
    int major;ulong number=0;
    delegate void Upload(P self,P surface,uint slot,P box,P source,uint pitch,uint depth);
    delegate void Paint12(P list,P handle,ref Rgb color,int count,ref D4 area);
    P surface,descriptor;
    int widthPx,heightPx;
    uint[] panel;
    public bool motion,running,blank;
    public int clock;
    static readonly Dictionary<char,string> Font=new Dictionary<char,string>{
      {'S',"111100111001111"},{'T',"111010010010010"},{'A',"010101111101101"},{'R',"110101110101101"},
      {'U',"101101101101111"},{'N',"100110101101101"},{'I',"111010010010111"},{'G',"111100101101111"},
      {'D',"110101101101110"},{'X',"101101010101101"},{'1',"010110010010111"},{'2',"111001111100111"}
    };
    void Rect(int x,int y,int w,int h,uint rgb){
      var red=(rgb>>16)&255;var green=(rgb>>8)&255;var blue=rgb&255;
      if(major==12){
        var area=new D4{a=x,b=y,c=x+w,d=y+h};
        var paint=new Rgb{r=red/255f,g=green/255f,b=blue/255f,a=1};
        Fn<Paint12>(list,48)(list,descriptor,ref paint,1,ref area);
      }else if(major==11){
        uint value=0xff000000u|(blue<<16)|(green<<8)|red;
        for(int j=y;j<y+h;j++)for(int i=x;i<x+w;i++)panel[j*widthPx+i]=value;
      }
    }
    void Word(string name,int x,int y,int scale,uint rgb){
      foreach(char ch in name){
        var shape=Font[ch];
        for(int j=0;j<15;j++)if(shape[j]=='1')Rect(x+j%3*scale,y+j/3*scale,scale,scale,rgb);
        x+=scale*4;
      }
    }
    void DrawPanel(){
      Rect(0,0,widthPx,heightPx,0x101a2b);
      if(widthPx>408){
        Rect(0,50,widthPx,heightPx-50,motion?0x285ac6u:0xc2363fu);
        // Continuous display presents, including during DuplicateOutput initialization.
        Rect(widthPx-150,heightPx-80,100,24,clock%2==0?0xFFFFFFu:0x303030u);
      }
      Rect(0,0,widthPx,50,0x17253d);
      Word(major==11?"DX11":"DX12",22,18,3,0xEAF3FF);
      Rect(248,19,138,10,0x2A4261);
      Rect(248,19,motion?(6+clock*4%132):48,10,0xFFC756);
      Rect(103,85,202,62,0x07101D);
      Rect(103,81,202,62,running?0x74E9B2u:0x68CAFFu);
      var str=running?"RUNNING":"START";
      Word(str,204-(str.Length*4-1)*2,102,4,0x0D1C30);
      Rect(22,191,364,2,0x283D59);
      for(int i=0;i<5;i++)Rect(22+12*i,202,7,7,i<(running?5:1)?0x74E9B2u:0x283D59u);
      if(blank)Rect(0,0,widthPx,heightPx,0x000000);
      if(major==11){
        var pin=GCHandle.Alloc(panel,GCHandleType.Pinned);
        try{Fn<Upload>(ctx,48)(ctx,surface,0,P.Zero,pin.AddrOfPinnedObject(),(uint)(widthPx*4),0);}
        finally{pin.Free();}
      }
    }
    public string label;
    public Gpu(P hwnd,int width,int height,string tag){
      label=tag; widthPx=width;heightPx=height;panel=new uint[width*height];
      if(tag=="gdi")return;
      if(tag=="dx9"){
        major=9;
        var api=Keep(Direct3DCreate9(32));
        Params9 p=new Params9{w=(uint)width,h=(uint)height,buffers=1,swap=1,window=hwnd,windowed=1,interval=0x80000000};
        Check(Fn<Make9>(api,16)(api,0,1,hwnd,0x40,ref p,out dev));Keep(dev);
        return;
      }
      Dxgi d=new Dxgi{w=(uint)width,h=(uint)height,den=1,format=28,samples=1,usage=0x20,buffers=2,window=hwnd,windowed=1,swap=tag=="dx11-blt"?0:4};
      if(tag.StartsWith("dx11")){
        major=11;uint level;
        Check(D3D11CreateDeviceAndSwapChain(P.Zero,1,P.Zero,0,P.Zero,0,7,ref d,out chain,out dev,out level,out ctx));
        Keep(dev);Keep(ctx);Keep(chain);
        var texId=new Guid("6f15aaf2-d208-4e89-9ab4-489535d34f9c");P tex;
        Check(Fn<Buffer>(chain,9)(chain,0,ref texId,out tex));Keep(tex);surface=tex;
        Check(Fn<View11>(dev,9)(dev,tex,P.Zero,out rt));Keep(rt);return;
      }
      if(tag!="dx12")throw new Exception("bad fixture");
      major=12;
      Guid id=new Guid("189819f1-1db6-4b57-be54-1821339b85f7");
      Check(D3D12CreateDevice(P.Zero,0xb000,ref id,out dev));Keep(dev);
      D4 desc=new D4();id=new Guid("0ec870a6-5d7e-4c22-8cfc-5baae07616ed");
      Check(Fn<CreateDesc>(dev,8)(dev,ref desc,ref id,out queue));Keep(queue);
      id=new Guid("770aae78-f26f-4dba-a829-253c83d1b387");P factory;
      Check(CreateDXGIFactory1(ref id,out factory));Keep(factory);
      Check(Fn<Swap>(factory,10)(factory,queue,ref d,out chain));Keep(chain);
      id=new Guid("94d99bdb-f1f8-4ab0-b236-7da0170edab1");Check(Marshal.QueryInterface(chain,ref id,out chain3));Keep(chain3);
      id=new Guid("6102dee4-af59-4b09-b999-b44d73f09b24");
      Check(Fn<Alloc>(dev,9)(dev,0,ref id,out alloc));Keep(alloc);
      id=new Guid("5b160d0f-ac1b-4185-8ba8-b3ae42a5a455");
      Check(Fn<MakeList>(dev,12)(dev,0,0,alloc,P.Zero,ref id,out list));Keep(list);
      Check(Fn<Simple>(list,9)(list));
      id=new Guid("8efb471d-616c-4f49-90f7-127bb763fa51");desc=new D4{a=2,b=2};P heap;
      Check(Fn<CreateDesc>(dev,14)(dev,ref desc,ref id,out heap));Keep(heap);
      P start;Fn<HeapStart>(heap,9)(heap,out start);
      uint step=Fn<U32>(dev,15)(dev,2);
      id=new Guid("696442be-a72e-4059-bc79-5b5c98040fad");
      for(uint i=0;i<2;i++){
        Check(Fn<Buffer>(chain,9)(chain,i,ref id,out buffers[i]));Keep(buffers[i]);
        descs[i]=P.Add(start,(int)(i*step));
        Fn<View12>(dev,20)(dev,buffers[i],P.Zero,descs[i]);
      }
      id=new Guid("0a753dcf-c4d8-4b91-adf6-be5a60d95a76");
      Check(Fn<Fence>(dev,36)(dev,0,0,ref id,out fence));Keep(fence);
    }
    public void Frame(Color c){
      if(major==0)return;
      if(major==9){
        Check(Fn<Clear9>(dev,43)(dev,0,P.Zero,1,unchecked((uint)c.ToArgb()),1,0));
        Check(Fn<Present9>(dev,17)(dev,P.Zero,P.Zero,P.Zero,P.Zero));return;
      }
      var color=new Rgb{r=c.R/255f,g=c.G/255f,b=c.B/255f,a=1};
      if(major==11)DrawPanel();
      if(major==12){
        uint index=Fn<Index>(chain3,36)(chain3);
        Check(Fn<Simple>(alloc,8)(alloc));
        Check(Fn<ResetList>(list,10)(list,alloc,P.Zero));
        var b=new Barrier{resource=buffers[index],subresource=0xffffffff,from=0,to=4};
        Fn<Barriers>(list,26)(list,1,ref b);
        descriptor=descs[index]; DrawPanel();
        b.from=4;b.to=0;Fn<Barriers>(list,26)(list,1,ref b);
        Check(Fn<Simple>(list,9)(list));
        Fn<Submit>(queue,10)(queue,1,ref list);
      }
      Check(Fn<Present>(chain,8)(chain,1,0));
      if(major==12){
        Check(Fn<Signal>(queue,14)(queue,fence,++number));
        var sw=Stopwatch.StartNew();
        while(Fn<Completed>(fence,8)(fence)<number){if(sw.ElapsedMilliseconds>1500)throw new Exception("GPU timeout");System.Threading.Thread.Sleep(1);}
      }
    }
}
sealed class TestWindow:Form{
    [DllImport("user32.dll")]static extern bool SetProcessDpiAwarenessContext(P dpi);
    [DllImport("user32.dll")]static extern bool RegisterRawInputDevices([In] Device[] p,uint n,uint length);
    [StructLayout(LayoutKind.Sequential)]struct Device{public ushort page,usage;public uint flags;public P window;}
    [DllImport("user32.dll")]static extern uint GetRawInputData(P input,uint command,out Raw data,ref uint size,uint headerBytes);
    [StructLayout(LayoutKind.Sequential)]struct Raw{public uint kind,bytes;public P dev,param;public ushort flags,pad,buttons,data;public uint rawbuttons;public int x,y;public uint extra;}
    [DllImport("user32.dll")]static extern P GetForegroundWindow();
    [DllImport("kernel32.dll")]static extern uint SetErrorMode(uint mode);
    readonly string folder,tag;
    readonly Stopwatch timer=Stopwatch.StartNew();
    readonly Timer tick=new Timer();
    Gpu gpu; Color color;
    CoffeeGamePort port;
    int posX=100,posY=100,yaw;
    string lastKey="";
    int frames,down,up,rawDown,rawUp,prints;
    [DllImport("user32.dll")]static extern bool SetForegroundWindow(P h);
    bool focused,rawOk,moving;
    string state="red";
    public TestWindow(string folder,string tag,string mode) {
      this.folder=folder;this.tag=tag;
      Text="PI Coffee / HUD fixture "+tag;
      FormBorderStyle=(mode=="bare"||mode=="full")?FormBorderStyle.None:FormBorderStyle.FixedSingle;
      ShowInTaskbar=true;MaximizeBox=false;MinimizeBox=false;StartPosition=FormStartPosition.Manual;
      var bounds=Screen.PrimaryScreen.WorkingArea;Location=new Point(bounds.X+45,bounds.Y+75);
      AutoScaleMode=AutoScaleMode.None;
      ClientSize=new Size(408,228);BackColor=Color.Black;
      if(mode=="full")Bounds=Screen.PrimaryScreen.Bounds;
      tick.Interval=33;
      tick.Tick+=delegate{try{Loop();}catch(Exception e){File.WriteAllText(Path.Combine(folder,"error"),e.GetType().Name+" "+e.Message);Close();}};
    }
    protected override void OnShown(EventArgs args){
      base.OnShown(args);
      port=new CoffeeGamePort(Handle);
      gpu=new Gpu(Handle,ClientSize.Width,ClientSize.Height,tag);
      rawOk=RegisterRawInputDevices(new Device[]{new Device{page=1,usage=2,flags=0,window=Handle}},1,(uint)Marshal.SizeOf(typeof(Device)));
      Activate();
      Loop();tick.Start();
      File.WriteAllText(Path.Combine(folder,"hwnd"),Handle.ToInt64().ToString());
    }
    void Loop(){
      if(timer.ElapsedMilliseconds>45000||File.Exists(Path.Combine(folder,"stop"))){Close();return;}
      if(!focused&&File.Exists(Path.Combine(folder,"focus"))){focused=true;Activate();SetForegroundWindow(Handle);}
      if(File.Exists(Path.Combine(folder,"blue")))state="blue";
      if(File.Exists(Path.Combine(folder,"motion")))state="motion";
      color=state=="motion"?Color.FromArgb(55,76+(frames*4)%125,196):state=="blue"?Color.FromArgb(43,88,203):Color.FromArgb(194,54,63);
      gpu.motion=state=="motion"&&!File.Exists(Path.Combine(folder,"pause"));
      if(state=="motion"&&!moving){moving=true;gpu.running=false;}
      gpu.clock=frames;
      if(File.Exists(Path.Combine(folder,"replace")))gpu.running=false;
      gpu.blank=File.Exists(Path.Combine(folder,"blank"));
      string held=port.Held;
      if(held!=lastKey)File.AppendAllText(Path.Combine(folder,"moves"),(held==""?"release":held)+"\n");
      lastKey=held;
      switch(held){
        case "W":posY--;break;case "S":posY++;break;
        case "D":posX++;break;case "A":posX--;break;
        case "Left":yaw--;break;case "Right":yaw++;break;
      }
      gpu.Frame(color);
      port.Publish(1,posX,posY,yaw);
      frames++;
      if(frames%3==1)Report();
    }
    void Report(){
      string info=String.Join(",",new string[]{state,frames.ToString(),down.ToString(),up.ToString(),rawDown.ToString(),rawUp.ToString(),prints.ToString(),rawOk?"1":"0",GetForegroundWindow()==Handle?"1":"0"});
      try{File.WriteAllText(Path.Combine(folder,"status"),info);}catch(IOException){}
    }
    protected override void WndProc(ref Message m){
      IntPtr answer;
      if(port!=null&&port.Receive(m.Msg,m.WParam,m.LParam,out answer)){m.Result=answer;return;}
      if(m.Msg==0x201)down++;
      if(m.Msg==0x202){
        up++;
        int x=(int)(m.LParam.ToInt64()&65535);
        int y=(int)((m.LParam.ToInt64()>>16)&65535);
        if(gpu!=null&&x>=103&&x<305&&y>=81&&y<143){
           gpu.running=true;
           File.AppendAllText(Path.Combine(folder,"hits"),(gpu.motion?"animated":(moving?"paused":"still"))+","+x+","+y+","+frames+"\n");
        }
      }
      if(m.Msg==0x317||m.Msg==0x318)prints++;
      if(m.Msg==0xff){
        uint size=(uint)Marshal.SizeOf(typeof(Raw));
        Raw data;
        if(GetRawInputData(m.LParam,0x10000003,out data,ref size,(uint)(8+2*P.Size))==size && data.kind==0){
          if((data.buttons&1)!=0)rawDown++;
          if((data.buttons&2)!=0)rawUp++;
        }
      }
      base.WndProc(ref m);
    }
    protected override void OnFormClosed(FormClosedEventArgs e){
      tick.Stop();if(gpu!=null)gpu.Dispose();base.OnFormClosed(e);
    }
    [STAThread]static void Main(string[] args){
      SetErrorMode(3);SetProcessDpiAwarenessContext(new P(-4));
      Application.SetUnhandledExceptionMode(UnhandledExceptionMode.ThrowException);
      try{Application.Run(new TestWindow(args[0],args[1],args[2]));}
      catch(Exception e){File.WriteAllText(Path.Combine(args[0],"error"),e.GetType().Name+" "+e.Message);Environment.ExitCode=1;}
    }
}
