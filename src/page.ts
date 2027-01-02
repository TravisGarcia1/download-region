import { setUpThemeSwitch } from "./theme";
import { setUpSimpleSwitch } from "./view";

setUpThemeSwitch();
const simple = document.getElementById("simple");
if (simple) setUpSimpleSwitch(simple);
