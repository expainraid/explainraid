import { arrayView } from "./arrayView.js";
import { rmwDemo } from "./rmw.js";
import { compareTable } from "./compare.js";

document.querySelectorAll(".viz[data-level]").forEach(el => arrayView(el, el.dataset.level, +el.dataset.n));
rmwDemo(document.getElementById("rmw"));
compareTable();
