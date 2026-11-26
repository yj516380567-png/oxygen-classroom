import * as T from "three";
import { deskStatus, type DeskData } from "./officeData";

export type Painter = (context:CanvasRenderingContext2D,width:number,height:number)=>void;
export function liveSurface(width:number,height:number,shape:T.BufferGeometry,transparent=false) {
  const canvas=document.createElement("canvas");
  canvas.width=width;canvas.height=height;
  const context=canvas.getContext("2d");
  if(!context)throw new Error("Office display textures are unavailable");
  const texture=new T.CanvasTexture(canvas);
  texture.colorSpace=T.SRGBColorSpace;
  const material=new T.MeshBasicMaterial({map:texture,toneMapped:false,transparent,depthWrite:!transparent});
  const mesh=new T.Mesh(shape,material);
  let displayed:string|undefined;
  return {
    mesh,
    update(key:string,painter:Painter) {
      if(key===displayed)return;
      displayed=key;
      context.clearRect(0,0,width,height);
      painter(context,width,height);texture.needsUpdate=true;
    },
    dispose(){texture.dispose();material.dispose();},
  };
}

export function text(ctx:CanvasRenderingContext2D,value:string,x:number,y:number,size:number,color:string,maxWidth?:number,weight=600) {
  ctx.font=`${weight} ${size}px system-ui, sans-serif`;
  ctx.fillStyle=color;
  if(maxWidth!==undefined&&ctx.measureText(value).width>maxWidth){
    const clipped=Array.from(value);
    while(clipped.length&&ctx.measureText(clipped.join("")+"…").width>maxWidth)clipped.pop();
    value=clipped.join("")+"…";
  }
  ctx.fillText(value,x,y);
}

export function deskPainter(desk:DeskData):Painter {
  return (ctx,w,h)=>{
    const active=desk.status==="working", tone=active?"#97d9b4":desk.status==="queued"?"#edd18c":desk.status==="error"?"#e9a68e":"#b6c8c2";
    ctx.fillStyle="#253b3a";ctx.fillRect(0,0,w,h);
    ctx.fillStyle=tone;ctx.fillRect(0,0,7,h);
    text(ctx,desk.name,20,34,25,"#f1f4e8",w-37);
    text(ctx,deskStatus[desk.status]??"等待状态",20,76,34,tone,w-37);
    text(ctx,desk.phase,20,113,20,"#f1f4e8",w-35,500);
    ctx.fillStyle="#3c5551";ctx.fillRect(20,137,w-40,6);
    if(desk.progress!==undefined){
      ctx.fillStyle=tone;ctx.fillRect(20,137,(w-40)*T.MathUtils.clamp(desk.progress/100,0,1),6);
      text(ctx,`${desk.progress}%`,20,165,19,"#e2eee2");
    }
  };
}
