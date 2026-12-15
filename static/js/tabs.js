/* Local panels switch immediately. A sheet that rebuilds one body keeps
   its pressed buttons and its own click handler. */
(() => {
  function enhanceRadios(list) {
    const set = list.closest(".tab-set");
    const panels = set.querySelectorAll(":scope > .panel");
    list.setAttribute("role", "tablist");
    list.setAttribute("aria-label", set.getAttribute("aria-label"));
    set.removeAttribute("role");
    set.removeAttribute("aria-label");
    const radios = [...list.querySelectorAll("input.tab")];
    radios.forEach((radio, index) => {
      const label = radio.closest("label");
      const panel = panels[index];
      radio.hidden = true;
      radio.remove();

      const tab = document.createElement("button");
      tab.type = "button";
      tab.disabled = radio.disabled;
      tab.id = radio.id + "-tab";
      tab.className = label.className;
      tab.setAttribute("role", "tab");
      tab.setAttribute("aria-selected", String(radio.checked));
      tab.append(...label.childNodes);
      label.replaceWith(tab);
      panel.id ||= radio.id + "-panel";
      panel.setAttribute("role", "tabpanel");
      panel.setAttribute("aria-labelledby", tab.id);
      if (!panel.firstElementChild?.matches("pre[tabindex]")) panel.tabIndex = 0;
      tab.setAttribute("aria-controls", panel.id);
    });
    set.prepend(...radios);
    return radios;
  }

  for (const list of document.querySelectorAll(".tabs,.sheet-tabs")) {
    const radios = list.querySelector("label > input.tab") ? enhanceRadios(list) : [];
    const tabs = [...list.querySelectorAll('[role="tab"],.sheet-tab')];
    function select(active) {
      tabs.forEach((tab, index) => {
        const selected = tab === active;
        tab.tabIndex = selected ? 0 : -1;
        tab.setAttribute("aria-selected", String(selected));
        document.getElementById(tab.getAttribute("aria-controls")).hidden = !selected;
        // The code notes follow the same checked input with or without script.
        if (selected && radios.length) radios[index].checked = true;
      });
    }
    if (list.matches('[role="tablist"]')) {
      select(list.querySelector('[aria-selected="true"]'));
      for (const tab of tabs) {
        tab.addEventListener("click", () => {
          select(tab);
          tab.focus({ preventScroll: true });
        });
      }
    }
    list.addEventListener("keydown", (event) => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      const enabled = tabs.filter((tab) => !tab.disabled);
      const index = enabled.indexOf(event.target);
      if (index < 0) return;
      let next;
      switch (event.key) {
        case "ArrowLeft": next = enabled.at(index - 1); break;
        case "ArrowRight": next = enabled[(index + 1) % enabled.length]; break;
        case "Home": next = enabled[0]; break;
        case "End": next = enabled.at(-1); break;
        default: return;
      }
      event.preventDefault();
      next.focus({ preventScroll: true });
      next.click();
    });
    list.addEventListener("focusin", (event) => {
      // Reveal the keyboard target in this strip only. Scrolling ancestors
      // would also move the page or the dialog containing the strip.
      if (list.scrollWidth <= list.clientWidth) return;
      const bounds = list.getBoundingClientRect();
      const tab = event.target.getBoundingClientRect();
      const pad = parseFloat(getComputedStyle(list).scrollPaddingInlineEnd) || 0;
      if (tab.left < bounds.left + pad) list.scrollLeft += tab.left - bounds.left - pad;
      else if (tab.right > bounds.right - pad) list.scrollLeft += tab.right - bounds.right + pad;
    });
  }

  // The strip, code and table wrappers use the same local scroll cues.
  // Never scroll a container to update its mask.
  function edges(box) {
    box.classList.toggle("more-left", box.scrollLeft > 1);
    box.classList.toggle("more-right", box.scrollWidth - box.clientWidth - box.scrollLeft > 1);
  }
  const sizes = new ResizeObserver(entries => {
    for (const { target } of entries) edges(target);
  });
  const scrollers = document.querySelectorAll(
    ".tabs,.sheet-tabs,.side-nav,.side-menu,.member-list,.scroll,.ip-table,.link-features,.addr[role=region],pre,.install code,.circuit-stage"
  );
  for (const box of scrollers) {
    if (box.matches(".install code")) box.tabIndex = 0;
    sizes.observe(box);
    box.addEventListener("scroll", () => edges(box), { passive: true });
  }
  document.fonts.ready.then(() => scrollers.forEach(edges));
})();
