const $=s=>document.querySelector(s);
const view=$("#view");

async function api(url){
  const r=await fetch(url);
  const t=await r.text();
  if(!r.ok) throw Error(t);
  try{return JSON.parse(t);}
  catch{return t;}
}

function esc(s){
  return String(s)
    .replaceAll("&","&amp;")
    .replaceAll("<","&lt;")
    .replaceAll(">","&gt;");
}

function pre(x){
  if(typeof x!="string") x=JSON.stringify(x,null,2);
  return `<pre>${esc(x)}</pre>`;
}

function card(title,body){
  return `<section class="card"><h2>${esc(title)}</h2>${body}</section>`;
}

function table(rows){

  if(!rows.length)
    return "<p><i>Empty</i></p>";

  const cols=Object.keys(rows[0]);

  let html="<table><tr>";

  for(const c of cols)
    html+=`<th>${esc(c)}</th>`;

  html+="</tr>";

  for(const row of rows){

    html+="<tr>";

    for(const c of cols)
      html+=`<td>${esc(row[c])}</td>`;

    html+="</tr>";

  }

  html+="</table>";

  return html;

}

async function refreshSidebar(){

  const [wal,sst]=await Promise.all([
    api("/api/wal"),
    api("/api/sst")
  ]);

  $("#wal-list").innerHTML="";

  for(const f of wal){

    const a=document.createElement("a");
    a.href="#";
    a.textContent=`${f.name} (${f.size})`;

    a.onclick=e=>{
      e.preventDefault();
      showWal(f.name);
    };

    $("#wal-list").appendChild(a);

  }

  $("#sst-list").innerHTML="";

  for(const f of sst){

    const a=document.createElement("a");
    a.href="#";
    a.textContent=`${f.name} (${f.size})`;

    a.onclick=e=>{
      e.preventDefault();
      showSst(f.name);
    };

    $("#sst-list").appendChild(a);

  }

}

async function overview(){

  const s=await api("/api/summary");

  $("#summary").textContent=s.database;

  view.innerHTML=

    card("Overview",`

<table>

<tr><td>Files</td><td>${s.files}</td></tr>
<tr><td>WAL files</td><td>${s.wal}</td></tr>
<tr><td>SST files</td><td>${s.sst}</td></tr>

</table>

`)

+

card(
"Properties",
table(
Object.entries(s.stats).map(([k,v])=>({property:k,value:v}))
)
);

}

async function files(){

  const f=await api("/api/files");

  view.innerHTML=

    card(
      "Files",
      table(f)
    );

}

async function keys(){

  const limit=100;

  const data=
    await api(`/api/keys?limit=${limit}`);

  view.innerHTML=

    card(
      `First ${limit} Keys`,
      table(data)
    );

}

async function wal(){

  const data=
    await api("/api/wal");

  view.innerHTML=
    card(
      "WAL Files",
      table(data)
    );

}

async function showWal(name){

  view.innerHTML=
    card(
      name,
      "<p>Loading...</p>"
    );

  const data=
    await api(
      "/api/wal/"
      +
      encodeURIComponent(name)
    );

  view.innerHTML=
    card(
      name,
      pre(data.text)
    );

}

async function sst(){

  const data=
    await api("/api/sst");

  view.innerHTML=
    card(
      "SST Files",
      table(data)
    );

}

async function showSst(name){

  view.innerHTML=
    card(
      name,
      "<p>Loading...</p>"
    );

  const data=
    await api(
      "/api/sst/"
      +
      encodeURIComponent(name)
    );

  view.innerHTML=
    card(
      name,
      pre(data.text)
    );

}

async function manifest(){

  const data=
    await api("/api/manifest");

  view.innerHTML=
    card(
      "Manifest",
      pre(data)
    );

}

const pages={
  overview,
  files,
  keys,
  wal,
  sst,
  manifest
};

document
.querySelectorAll("button[data-page]")
.forEach(b=>{

  b.onclick=()=>{

    pages[
      b.dataset.page
    ]();

  };

});

$("#refresh").onclick=async()=>{

  await refreshSidebar();
  await overview();

};

(async()=>{

  await refreshSidebar();
  await overview();

})();
