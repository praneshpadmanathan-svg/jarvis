const svg = document.querySelector("#lamp svg"), note = document.getElementById("lampnote");
document.getElementById("lamp").addEventListener("click", () => {
  const bad = !svg.classList.contains("bad");
  svg.classList.toggle("bad", bad);
  svg.classList.toggle("good", !bad);
  svg.classList.remove("pop"); void svg.getBoundingClientRect(); svg.classList.add("pop");
  note.textContent = bad ? "You said a party. Here’s 25." : "How many people?";
});
svg.addEventListener("animationend", (e) => { if (e.animationName === "pop") svg.classList.remove("pop"); });

const dinners = {
  qme: ["Chili eggs on toast", "Fry 2 eggs in hot butter with chili flakes until the edges crisp. Pile onto toast with a squeeze of lemon and salt."],
  qmc: ["Garlic chicken wrap", "Slice 1 chicken breast thinly and fry with garlic and paprika until there’s no pink left, about 6 minutes. Wrap with yogurt, lettuce and lemon."],
  qmn: ["Garlic spaghetti", "Boil a handful of spaghetti. Gently warm 2 sliced garlic cloves and chili in 3 tablespoons of olive oil. Toss with a splash of the pasta water."],
  qke: ["Egg fried rice", "Scramble 4 eggs and set aside. Fry 4 cups of cold cooked rice with frozen peas and soy sauce, then stir the eggs back in. Feeds 4."],
  qkc: ["Chicken quesadillas", "Fry 2 thinly sliced breasts until there’s no pink left. Fold into 4 tortillas with cheese, toast both sides and cut into triangles."],
  qkn: ["Tomato butter pasta", "Simmer a tin of tomatoes with a big knob of butter and a pinch of sugar while a pound of pasta boils. Cheese on top. Feeds 4."],
  lme: ["Shakshuka for one", "Soften an onion and a pepper for 15 minutes. Add half a tin of tomatoes and cumin, simmer 10. Crack in 2 eggs, cover for 6. Eat with bread."],
  lmc: ["Lemon chicken tray", "Put 2 thighs, small potato chunks, lemon and olive oil on a tray. 425°F for 40 minutes, until the juices run clear. Nothing to stir."],
  lmn: ["Red lentil soup", "Soften an onion for 8 minutes. Add half a cup of red lentils, cumin and 3 cups of stock. Simmer 20 minutes and finish with lemon."],
  lke: ["Potato and cheese frittata", "Fry sliced potatoes until soft, about 15 minutes. Pour over 8 beaten eggs and cheese, cook on low for 12, then finish under the broiler. Feeds 4."],
  lkc: ["Sticky drumsticks", "Toss 8 drumsticks in soy, garlic and a little brown sugar. Roast with carrots at 425°F for 40 minutes, until cooked through. Feeds 4."],
  lkn: ["Two-bean chili", "Soften an onion with mild chili powder. Add 2 tins of beans and a tin of tomatoes, simmer 25 minutes, serve on rice with cheese. Feeds 4."],
};
const form = document.getElementById("qs"), out = document.getElementById("out");
form.addEventListener("change", () => {
  const f = new FormData(form), key = ["t", "w", "h"].map((k) => f.get(k) || "").join("");
  const left = 3 - key.length;
  if (left) { out.innerHTML = `<p class="hint">${left === 2 ? "Two more" : "Last one"}.</p>`; return; }
  const [name, how] = dinners[key];
  out.innerHTML = `<div class="in"><h4>${name}</h4><p>${how}</p></div>`;
});
