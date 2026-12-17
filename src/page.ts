import { setUpThemeSwitch } from "./theme";
import { setUpSimpleSwitch } from "./view";

const theme = document.getElementById("theme");
if (theme) setUpThemeSwitch(theme);
const simple = document.getElementById("simple");
if (simple) setUpSimpleSwitch(simple);
