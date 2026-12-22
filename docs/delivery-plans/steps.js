// Progress is personal to this browser. Each checklist item has a stable id.
(() => {
  const pages = [...document.querySelectorAll("article")];
  const links = [...document.querySelectorAll(".selector")];
  const inputs = [...document.querySelectorAll(".checks input")];
  const key = "lantern.plans.v1." + document.body.dataset.plan;
  const warning = document.querySelector("#warning");
  const meter = document.querySelector("progress");
  const count = document.querySelector("#count");
  const heading = document.querySelector("h1");
  const overview = document.title;

  function update() {
    const checked = inputs.filter(box => box.checked);
    count.textContent = checked.length + " of " + inputs.length;
    meter.value = checked.length;
    links.forEach((link, index) => {
      const page = pages[index];
      const done = !page.querySelector("input:not(:checked)");
      const marker = link.querySelector(".num");
      marker.textContent = done ? "✓" : String(index + 1).padStart(2, "0");
      marker.setAttribute("aria-label", done ? "Complete" : "Step " + (index + 1));
      link.classList.toggle("done", done);
    });
  }

  function load() {
    try {
      const saved = new Set(JSON.parse(localStorage.getItem(key) || "[]"));
      for (const input of inputs) input.checked = saved.has(input.id);
    } catch {
      warning.hidden = false;
    }
    update();
  }

  function select(scroll) {
    const index = Math.max(0, pages.findIndex(page => "#" + page.id === location.hash));
    for (let i = 0; i < pages.length; i++) {
      pages[i].hidden = i !== index;
      if (i === index) links[i].setAttribute("aria-current", "step");
      else links[i].removeAttribute("aria-current");
    }
    document.title = pages[index].querySelector("h2").textContent + " · " + overview;
    if (scroll) {
      pages[index].querySelector("h2").focus({preventScroll: true});
      const target = matchMedia("(max-width:780px)").matches ? pages[index] : heading;
      target.scrollIntoView({block:"start"});
    }
  }

  for (const input of inputs) {
    input.addEventListener("change", () => {
      update();
      try {
        localStorage.setItem(key, JSON.stringify(inputs.filter(box => box.checked).map(box => box.id)));
      } catch {
        warning.hidden = false;
      }
    });
  }
  addEventListener("storage", event => { if (event.key === key) load(); });
  addEventListener("hashchange", () => select(true));
  for (const link of links) link.addEventListener("click", () => {
    if (link.hash === location.hash) select(true);
  });
  load();
  select(false);
})();
