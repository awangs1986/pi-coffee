// Optional contract for a developer's OWN interactive Windows test build.
// Target owns the dead-man timer. No OS keyboard injection or global state.
using System;
using System.Runtime.InteropServices;
using System.Diagnostics;

public sealed class CoffeeGamePort {
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern uint RegisterWindowMessage(string s);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern bool SetProp(IntPtr h,string name,IntPtr value);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern IntPtr GetProp(IntPtr h,string name);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern IntPtr SendMessageTimeout(IntPtr h,uint msg,IntPtr w,IntPtr l,uint flags,uint ms,out IntPtr result);
    [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref Last info);
    [StructLayout(LayoutKind.Sequential)] struct Last {public int size;public uint tick;}
    const string Prefix="PI.Coffee.Test.1.";
    static readonly string[] fields={"epoch","seq","scene","x","y","yaw","released"};
    static readonly uint message=RegisterWindowMessage(Prefix+"Pulse");
    static readonly string[] Keys={"","W","A","S","D","Left","Right"};
    readonly IntPtr hwnd;
    readonly int epoch;
    int seq,scene,active,deadline,released;
    bool interrupted;
    uint userAt;
    static uint User(){
        Last v=new Last{size=8};
        if(!GetLastInputInfo(ref v))throw new Exception("Input unavailable");
        return v.tick;
    }
    // Install this only in a test build, once per window instance.
    public CoffeeGamePort(IntPtr handle){
        if(IntPtr.Size!=8||message==0)throw new Exception("Unsupported");
        hwnd=handle;epoch=(Guid.NewGuid().GetHashCode()&0x3fffffff)+1;
    }
    public string Held {
        get{
            if(active!=0){
                if(GetForegroundWindow()!=hwnd||User()!=userAt){interrupted=true;active=0;}
                else if(unchecked(deadline-Environment.TickCount)<=0)active=0;
            }
            return Keys[active];
        }
    }
    // Call on the UI thread with actual game state, after simulating each tick.
    public void Publish(int currentScene,int x,int y,int yaw){
        if(scene!=currentScene&&active!=0){interrupted=true;active=0;}
        scene=currentScene;
        // A neutral simulation tick must be published before any next movement.
        if(active==0)released=seq;
        int[] values={epoch,seq,scene,x,y,yaw,released};
        long stamp=Stopwatch.GetTimestamp();
        Put("ready",0);
        for(int i=0;i<fields.Length;i++)Put(fields[i],(long)values[i]+2147483649L);
        Put("ready",stamp);
    }
    void Put(string field,long value){
        if(!SetProp(hwnd,Prefix+field,new IntPtr(value)))throw new Exception("Cannot publish");
    }
    // Route this registered message to the test input state in the target's window procedure.
    public bool Receive(int msg,IntPtr w,IntPtr l,out IntPtr answer){
        answer=IntPtr.Zero;
        if(msg!=message||message==0)return false;
        int generation=(int)(w.ToInt64()>>32),expected=(int)w.ToInt64();
        int op=(int)(l.ToInt64()>>32),end=(int)l.ToInt64();
        if(generation!=epoch||expected!=seq)return true;
        if(op==0){
            active=0;
            if(!interrupted&&GetForegroundWindow()==hwnd&&User()==userAt)answer=new IntPtr(1);
            return true;
        }
        int remaining=unchecked(end-Environment.TickCount);
        if(released!=seq||op<1||op>=Keys.Length||remaining<=0||remaining>750||Held!=""||GetForegroundWindow()!=hwnd)return true;
        interrupted=false;userAt=User();active=op;deadline=end;seq++;
        answer=new IntPtr(1);
        return true;
    }
    public static int[] Read(IntPtr window){
        for(int i=0;i<3;i++){
            int[] value=TryRead(window);
            if(value!=null)return value;
            System.Threading.Thread.Sleep(2);
        }
        return null;
    }
    static int[] TryRead(IntPtr window){
        long stamp=GetProp(window,Prefix+"ready").ToInt64();
        if(stamp<=0||GetForegroundWindow()!=window||IntPtr.Size!=8)return null;
        int[] values=new int[fields.Length];
        for(int i=0;i<fields.Length;i++){
            long raw=GetProp(window,Prefix+fields[i]).ToInt64();
            if(raw<=0||raw>4294967296L)return null;
            values[i]=(int)(raw-2147483649L);
        }
        long elapsed=Stopwatch.GetTimestamp()-stamp;
        if(stamp!=GetProp(window,Prefix+"ready").ToInt64()||elapsed<0||elapsed>Stopwatch.Frequency/2)return null;
        return values;
    }
    public static bool Send(IntPtr window,int epoch,int seq,int scene,string key,int duration){
        int op=Array.IndexOf(Keys,key);
        if(message==0||op<0||epoch<=0||seq<0)return false;
        if(op!=0){
            var state=Read(window);
            if(state==null||state[0]!=epoch||state[1]!=seq||state[2]!=scene||duration<30||duration>750)return false;
        }
        long a=((long)epoch<<32)|(uint)seq;
        long b=((long)op<<32)|unchecked((uint)(Environment.TickCount+duration));
        IntPtr result;
        return SendMessageTimeout(window,message,new IntPtr(a),new IntPtr(b),0x22,150,out result)!=IntPtr.Zero&&result.ToInt64()==1;
    }
}
