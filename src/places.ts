import { closestText } from "./closest";

const place = document.getElementById("place");
const closest = document.getElementById("closest");
if (place instanceof HTMLSelectElement && closest) {
  place.addEventListener("change", () => {
    closest.textContent = closestText(place.value ? place.value.split("|") : []);
  });
}
