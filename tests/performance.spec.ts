import { test, expect } from "@playwright/test";
import { build } from "esbuild";
import { resolve } from "node:path";
import { createReadPool } from "../apps/web/app/workspace/requests";

test("reads share only identical pending work and never cross a mutation", async () => {
  const pool = createReadPool();
  let calls = 0;
  const load = async () => ++calls;
  const read = (site = "a") => pool.run("inventory", { site }, load);
  const first = read();
  expect(read()).toBe(first);
  expect(read("b")).not.toBe(first);
  const write = () => pool.run("stockMove", {}, load);
  const writes = [write(), write()];
  expect(writes[0]).not.toBe(writes[1]);
  expect(read()).not.toBe(first);
  await Promise.all(writes);
  expect(await read()).toBe(6);
  await expect(
    pool.run("inventory", { site: "a" }, async () => {
      throw Error("offline");
    }),
  ).rejects.toThrow("offline");
  expect(await read()).toBe(7);
});

test("pages, incremental rendering and preferences stay within a workspace", async ({
  page,
}) => {
  const bundle = await build({
    bundle: true,
    write: false,
    jsx: "automatic",
    define: { "process.env.NODE_ENV": '"production"' },
    stdin: {
      resolveDir: resolve("apps/web"),
      loader: "tsx",
      contents: `
 import {createRoot} from "react-dom/client"
 import {useState} from "react"
 import {Pages,Stream,ViewScope,useView} from "./app/workspace/lists"
 const rows=Array.from({length:45},(_,i)=>i+1)
 function List(){
 const [filter,set]=useView("filter","")
 return <><input value={filter} onChange={e=>set(e.target.value)}/>
 <Pages title="Items" rows={rows} size={10}>{n=><span key={n}>{n}</span>}</Pages>
 <div id="feed" style={{height:240,overflow:"auto"}}><Stream size={15} title="items" rows={rows}>{n=><article key={n} style={{height:70}}>{n}</article>}</Stream></div></>}
 function App(){
 const [shown,toggle]=useState(true),[org,change]=useState(1)
 return <><button onClick={()=>toggle(!shown)}>Toggle</button><button onClick={()=>change(org+1)}>Switch</button><ViewScope key={org}>{shown&&<List/>}</ViewScope></>}
 createRoot(document.querySelector("main")).render(<App/>)
 `,
    },
  });
  await page.setContent("<main></main>");
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  const rows = page.locator("article");
  await expect(rows).toHaveCount(15);
  await page.getByText("Next", { exact: true }).click();
  await expect(page.getByText("11–20 of 45")).toBeVisible();
  await page
    .getByLabel("Items page", { exact: true })
    .selectOption({ label: "5" });
  await expect(page.getByText("41–45 of 45")).toBeVisible();
  await page.locator("#feed").evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  await expect(rows).toHaveCount(30);
  await page
    .getByText(/Load more/)
    .evaluate((el) => (el as HTMLElement).click());
  await expect(rows).toHaveCount(45);
  await page.locator("input").fill("beans");
  await page.getByText("Toggle").click();
  await page.getByText("Toggle").click();
  await expect(page.locator("input")).toHaveValue("beans");
  await page.getByText("Switch").click();
  await expect(page.locator("input")).toHaveValue("");
});
