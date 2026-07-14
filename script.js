const view =
    document.querySelector("#view");


async function api(url) {

    const r =
        await fetch(url);


    const text =
        await r.text();


    if (!r.ok) {

        throw new Error(text);

    }


    try {

        return JSON.parse(text);

    }
    catch {

        return text;

    }

}



function card(title, body) {

    return `
    <div class="card">

        <h2>${title}</h2>

        ${body}

    </div>
    `;

}



function pretty(obj) {

    return `
    <pre>${escapeHtml(
        JSON.stringify(obj,null,2)
    )}</pre>
    `;

}



function escapeHtml(s) {

    return String(s)
        .replaceAll("&","&amp;")
        .replaceAll("<","&lt;")
        .replaceAll(">","&gt;");

}



async function overview() {


    const [
        files,
        cf,
        stats
    ] =
    await Promise.all([
        api("/api/files"),
        api("/api/cf"),
        api("/api/stats")
    ]);



    view.innerHTML =

    card(
        "Files",
        pretty(files)
    )

    +

    card(
        "Column Families",
        pretty(cf)
    )

    +

    card(
        "Statistics",
        pretty(stats)
    );

}



async function keys() {


    const data =
        await api("/api/keys");


    let html = `

    <div class="card">

    <h2>Keys</h2>

    <table>

    <tr>
    <th>Key</th>
    <th>Value</th>
    </tr>

    `;


    for (const row of data) {

        html += `

        <tr class="key"
            data-key="${encodeURIComponent(row.key)}">

            <td>${escapeHtml(row.key)}</td>

            <td>${escapeHtml(row.value)}</td>

        </tr>

        `;

    }


    html += `
    </table>
    </div>
    `;


    view.innerHTML = html;



    document
    .querySelectorAll(".key")
    .forEach(el=>{

        el.onclick=async()=>{

            const key =
                el.dataset.key;


            const value =
                await api(
                    "/api/key/"+key
                );


            alert(
                JSON.stringify(
                    value,
                    null,
                    2
                )
            );

        };

    });

}



async function wal() {


    const files =
        await api("/api/wal/files");


    let html =
        card(
            "WAL Files",
            pretty(files)
        );


    for(const f of files){

        const data =
            await api(
                "/api/wal/"
                +
                encodeURIComponent(f.file)
            );


        html += card(
            f.file,
            `<pre>${escapeHtml(
                data.text
            )}</pre>`
        );

    }


    view.innerHTML=html;

}



async function sst() {


    const data =
        await api("/api/sst");


    view.innerHTML =
        card(
            "SST Files",
            pretty(data)
        );

}



async function tree() {


    const data =
        await api("/api/live-files");


    view.innerHTML =
        card(
            "Live SST Files",
            `<pre>${escapeHtml(
                data.text
            )}</pre>`
        );

}



async function manifest() {


    const data =
        await api("/api/manifest");


    view.innerHTML =
        card(
            "Manifest",
            `<pre>${escapeHtml(
                data.text
            )}</pre>`
        );

}



const pages = {

    overview,

    keys,

    wal,

    sst,

    tree,

    manifest

};



document
.querySelectorAll("button")
.forEach(btn=>{

    btn.onclick=()=>{

        pages[
            btn.dataset.page
        ]();

    };

});



overview();
