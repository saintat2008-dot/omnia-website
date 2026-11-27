const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
let category = "All", mode = "general", articles = [];
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
async function api(url, options={}) {
  const r = await fetch(url,{...options,headers:{"Content-Type":"application/json",...(options.headers||{})}});
  const data = await r.json().catch(()=>({}));
  if(!r.ok) throw new Error(data.error || "Something went wrong.");
  return data;
}
async function loadArticles(){
  const q=$("#search").value.trim();
  try{
    articles=await api(`/api/articles?q=${encodeURIComponent(q)}&category=${encodeURIComponent(category)}`);
    $("#articles").innerHTML=articles.length?articles.map(a=>`<article class="article-card"><span class="tag">${esc(a.category.toUpperCase())}</span><h3>${esc(a.title)}</h3><p>${esc(a.excerpt)}</p><a href="#" class="read" data-article="${a.id}">Read overview ↗</a></article>`).join(""):'<div class="empty">No articles found. Try another search.</div>';
  }catch(e){$("#articles").innerHTML=`<div class="empty">${esc(e.message)}</div>`;}
}
$("#search").addEventListener("input",loadArticles);
$("#clearSearch").addEventListener("click",()=>{$("#search").value="";loadArticles();});
$("#filters").addEventListener("click",e=>{const b=e.target.closest("[data-category]");if(!b)return;category=b.dataset.category;$$(".filter").forEach(x=>x.classList.toggle("active",x===b));loadArticles();});
$("#articles").addEventListener("click",e=>{const a=e.target.closest("[data-article]");if(!a)return;e.preventDefault();const item=articles.find(x=>x.id===Number(a.dataset.article));if(item)alert(`${item.title}\n\n${item.body}`);});
$$(".mode").forEach(b=>b.addEventListener("click",()=>{mode=b.dataset.mode;$$(".mode").forEach(x=>x.classList.toggle("active",x===b));}));
$$(".suggestions button").forEach(b=>b.addEventListener("click",()=>{$("#chatInput").value=b.textContent;$("#chatInput").focus();}));
$("#chatForm").addEventListener("submit",async e=>{
  e.preventDefault();const input=$("#chatInput"), question=input.value.trim();if(!question)return;
  addBubble(question,"user");input.value="";const pending=addBubble("Thinking…","bot");
  try{const data=await api("/api/chat",{method:"POST",body:JSON.stringify({message:question,mode})});pending.textContent=data.reply;}
  catch(err){pending.textContent=err.message;}
});
function addBubble(text,kind){const el=document.createElement("div");el.className=`bubble ${kind}`;el.textContent=text;$("#chatLog").append(el);$("#chatLog").scrollTop=$("#chatLog").scrollHeight;return el;}
$("#contactForm").addEventListener("submit",async e=>{e.preventDefault();const f=new FormData(e.currentTarget);$("#contactStatus").textContent="Sending…";try{await api("/api/contact",{method:"POST",body:JSON.stringify(Object.fromEntries(f))});$("#contactStatus").textContent="Message received. Thank you!";e.currentTarget.reset();}catch(err){$("#contactStatus").textContent=err.message;}});
$("#loginForm").addEventListener("submit",async e=>{e.preventDefault();const f=new FormData(e.currentTarget);try{await api("/api/admin/login",{method:"POST",body:JSON.stringify(Object.fromEntries(f))});$("#adminStatus").textContent="Signed in.";$("#loginForm").hidden=true;$("#dashboard").hidden=false;loadDashboard();}catch(err){$("#adminStatus").textContent=err.message;}});
async function loadDashboard(){try{const s=await api("/api/admin/stats");$("#stats").innerHTML=`<div class="stat"><b>${s.articles}</b><span>Articles</span></div><div class="stat"><b>${s.messages}</b><span>Messages</span></div>`;const [m,a]=await Promise.all([api("/api/admin/messages"),api("/api/admin/articles")]);$("#messages").innerHTML=m.map(x=>`<div class="admin-item"><b>${esc(x.name)}</b> · ${esc(x.email)}<p>${esc(x.message)}</p></div>`).join("")||'<p class="muted">No messages yet.</p>';$("#adminArticles").innerHTML=a.map(x=>`<div class="admin-item">${esc(x.title)} · ${x.published?"Published":"Hidden"} <button data-toggle="${x.id}">Toggle</button><button data-delete="${x.id}">Delete</button></div>`).join("");}catch(e){$("#adminStatus").textContent=e.message;}}
$("#articleForm").addEventListener("submit",async e=>{e.preventDefault();try{await api("/api/admin/articles",{method:"POST",body:JSON.stringify(Object.fromEntries(new FormData(e.currentTarget)))});e.currentTarget.reset();$("#adminStatus").textContent="Article published.";loadDashboard();loadArticles();}catch(err){$("#adminStatus").textContent=err.message;}});
$("#dashboard").addEventListener("click",async e=>{const t=e.target.closest("[data-toggle]"),d=e.target.closest("[data-delete]");try{if(t)await api(`/api/admin/articles/${t.dataset.toggle}`,{method:"PATCH"});if(d&&confirm("Delete this article?"))await api(`/api/admin/articles/${d.dataset.delete}`,{method:"DELETE"});loadDashboard();loadArticles();}catch(err){$("#adminStatus").textContent=err.message;}});
$("#logout").addEventListener("click",async()=>{await api("/api/admin/logout",{method:"POST"});$("#dashboard").hidden=true;$("#loginForm").hidden=false;$("#loginForm").reset();$("#adminStatus").textContent="Signed out.";});
$("#year").textContent=new Date().getFullYear();
loadArticles();
