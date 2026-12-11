use std::sync::Mutex;
#[derive(Clone,Copy,Default)]
#[repr(C)]
struct Rect {left:i32,top:i32,right:i32,bottom:i32}
#[link(name="user32")]
extern "system" {
 fn GetWindowRect(h:isize,r:*mut Rect)->i32;
 fn GetWindowLongPtrW(h:isize,i:i32)->isize;
 fn SetWindowLongPtrW(h:isize,i:i32,s:isize)->isize;
 fn GetParent(h:isize)->isize;
 fn SetParent(h:isize,p:isize)->isize;
 fn ShowWindow(h:isize,cmd:i32)->i32;
 fn IsWindowVisible(h:isize)->i32;
 fn IsWindow(h:isize)->i32;
 fn SetWindowPos(h:isize,after:isize,x:i32,y:i32,w:i32,height:i32,flags:u32)->i32;
}
struct Pane{handle:isize,style:isize,rect:Rect,visible:bool}
static PANE:Mutex<Option<Pane>>=Mutex::new(None);
pub fn attach(window:&tauri::WebviewWindow,handle:isize)->Result<(),String>{
 release();
 let parent=window.hwnd().map_err(|e|e.to_string())?.0 as isize;
 let mut slot=PANE.lock().map_err(|e|e.to_string())?;
 unsafe{
  if IsWindow(handle)==0||GetWindowLongPtrW(handle,-16)&0x40000000!=0{return Err("個体管理をほかの画面で使用しています".into())}
  let style=GetWindowLongPtrW(handle,-16);let mut rect=Rect::default();GetWindowRect(handle,&mut rect);
  let visible=IsWindowVisible(handle)!=0;ShowWindow(handle,0);
  SetWindowLongPtrW(handle,-16,(style & !0x80cf0000isize)|0x40000000);
  SetParent(handle,parent);
  if GetParent(handle)!=parent{SetWindowLongPtrW(handle,-16,style);if visible{ShowWindow(handle,8);}return Err("個体管理を配置できません".into())}
  *slot=Some(Pane{handle,style,rect,visible});
 }Ok(())
}
pub fn release(){
 if let Ok(mut slot)=PANE.lock(){if let Some(p)=slot.take(){unsafe{
  if IsWindow(p.handle)==0{return}
  ShowWindow(p.handle,0);SetParent(p.handle,0);SetWindowLongPtrW(p.handle,-16,p.style);
  SetWindowPos(p.handle,0,p.rect.left,p.rect.top,p.rect.right-p.rect.left,p.rect.bottom-p.rect.top,0x34);
  if p.visible{ShowWindow(p.handle,8);}
 }}}
}
#[tauri::command]
pub fn model_bounds(window:tauri::WebviewWindow,rect:Option<[i32;4]>)->Result<(),String>{
 if window.label()!="main"{return Err("メイン画面から操作してください".into())}
 if let Some([x,y,w,h])=rect{let slot=PANE.lock().map_err(|e|e.to_string())?;
  if let Some(p)=slot.as_ref(){unsafe{SetWindowPos(p.handle,0,x,y,w.max(1),h.max(1),0x50);}}
 }else{release()}Ok(())
}
