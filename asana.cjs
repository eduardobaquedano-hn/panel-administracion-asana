'use strict';
module.exports=function fictionalApi(){
 const owner={gid:'u-demo',name:'Administración demo',email:'titular@example.invalid',resource_type:'user'};
 const peer={gid:'u-2',name:'Coordinación demo',email:'equipo@example.invalid',resource_type:'user'};
 const project={gid:'p-1',name:'Proyecto de muestra',archived:false,resource_type:'project'};
 const archive={gid:'p-2',name:'Prueba histórica',archived:true,resource_type:'project'};
 const portfolio={gid:'port-demo',name:'Control Demo',workspace:{gid:'w-demo'}};
 const members=[project,archive,portfolio].map((r,i)=>({gid:'m-'+i,parent:r.gid,member:peer,access_level:'admin'})), items=new Set();
 return function request(address,opt={}){
   const url=new URL(address), p=url.pathname.replace('/api/1.0',''), q=url.searchParams;
   const method=(opt.method||'get').toLowerCase(), body=opt.payload?JSON.parse(opt.payload).data:{};
   let data;
   if(p==='/users/me'||p==='/users/'+owner.email||p==='/users/'+encodeURIComponent(owner.email))data=owner;
   else if(p==='/workspaces/w-demo')data={gid:'w-demo',name:'Espacio de prueba'};
   else if(p.endsWith('/workspace_memberships'))data=[owner,peer].map(user=>({user,is_active:true,is_guest:false,is_admin:user===owner}));
   else if(p.endsWith('/teams'))data=[{gid:'team-demo',name:'Equipo de prueba'}];
   else if(p.endsWith('/projects'))data=[project,archive].filter(r=>!q.has('archived')||String(r.archived)===q.get('archived'));
   else if(p==='/portfolios')data=[portfolio];
   else if(p==='/portfolios/'+portfolio.gid)data=portfolio;
   else if(p.endsWith('/addItem')){items.add(body.item);data={};}
   else if(p.endsWith('/items'))data=[project,archive].filter(x=>items.has(x.gid));
   else if(p==='/team_memberships')data=[{gid:'tm-1',user:peer,is_admin:true}];
   else if(p==='/memberships'&&method==='get')data=members.filter(m=>m.parent===q.get('parent')&&(!q.has('member')||m.member.gid===q.get('member')));
   else if(p==='/memberships'&&method==='post'){data={gid:'m-'+members.length,parent:body.parent,member:owner,access_level:body.access_level};members.push(data);}
   else if(p.startsWith('/memberships/')){data=members.find(x=>x.gid===p.split('/').pop());if(data&&method==='put')data.access_level=body.access_level;if(data)data={...data,parent:{gid:data.parent}};}
   return {getResponseCode:()=>data===undefined?404:200,getContentText:()=>JSON.stringify(data===undefined?{errors:[{message:'Recurso fuera de los ejemplos locales'}]}:{data,next_page:null}),getAllHeaders:()=>({})};
 };
};
