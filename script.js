async function get(url){

    const r = await fetch(url);

    return await r.json();

}



async function load(){


    const files =
        await get("/api/files");


    document.querySelector("#files")
        .textContent =
        JSON.stringify(
            files,
            null,
            2
        );


    const keys =
        await get("/api/keys");


    const tbody =
        document.querySelector("#keys");


    for(const k of keys){

        const tr =
            document.createElement("tr");


        tr.innerHTML =
        `
        <td>${k.key}</td>
        <td>${k.value}</td>
        `;


        tbody.appendChild(tr);

    }


    document.querySelector("#manifest")
        .textContent =
        (await get("/api/manifest"))
        .text;


    document.querySelector("#wal")
        .textContent =
        (await get("/api/wal"))
        .text;

}


load();
