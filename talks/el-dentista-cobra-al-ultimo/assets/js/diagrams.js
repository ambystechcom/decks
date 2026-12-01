// Diagram choreography for the Mermaid slides.
//
// Axo renders every ```mermaid fence into a .mermaid-diagram after Reveal is ready. This script
// waits for those SVGs and gives each part a start time (--d, in seconds), so the CSS in
// css/deck.css can tell the diagram in the order it is read:
//
//   flowchart  groups first, then the nodes left to right, then each edge and its label.
//   sequence   the actors, then one message at a time, top to bottom: the number pops, a packet
//              runs along the arrow from sender to receiver, the line and its label land.
//
// It only sets start times and adds packets. The resting state (no `section.present`) is the
// finished diagram, which is what the PDF export and reduced motion get.
(() => {
  'use strict';
  const SVGNS = 'http://www.w3.org/2000/svg';
  const at = (el, s) => el && el.style.setProperty('--d', s.toFixed(2) + 's');
  const num = (el, a) => parseFloat(el.getAttribute(a)) || 0;
  const centerX = (el) => { try { const b = el.getBBox(); return b.x + b.width / 2; } catch (e) { return 0; } };
  const centerY = (el) => { try { const b = el.getBBox(); return b.y + b.height / 2; } catch (e) { return 0; } };
  const finish = (holder, s) => {
    const section = holder.closest('section');
    if (section) section.style.setProperty('--diagram-done', s.toFixed(2) + 's');
  };

  function flowchart(holder, svg) {
    holder.classList.add('mm-flow');
    let t = 0.3;
    svg.querySelectorAll('g.cluster').forEach((c, k) => at(c, t + k * 0.15));
    t += 0.4;
    // a node's transform carries its position; sort left to right, then top to bottom
    const nodes = [...svg.querySelectorAll('g.node')].map((n) => {
      const m = /translate\(\s*([-\d.]+)[ ,]+([-\d.]+)/.exec(n.getAttribute('transform') || '');
      return { n, x: m ? +m[1] : centerX(n), y: m ? +m[2] : centerY(n) };
    }).sort((a, b) => a.x - b.x || a.y - b.y);
    nodes.forEach(({ n }, k) => at(n, t + k * 0.22));
    t += nodes.length * 0.22 + 0.15;
    const edges = [...svg.querySelectorAll('.edgePaths path, path.flowchart-link')];
    const labels = [...svg.querySelectorAll('.edgeLabels .edgeLabel')];
    // no pathLength here: Mermaid's flowing dashes (`animation: fast`) are measured in px
    edges.forEach((e, k) => {
      at(e, t + k * 0.35);
      at(labels[k], t + k * 0.35 + 0.3);
    });
    finish(holder, t + edges.length * 0.35 + 0.5);
  }

  function sequence(holder, svg) {
    holder.classList.add('mm-seq');
    svg.querySelectorAll('.actor, .actor-box, text.actor, .actor-line, .actor-top, .actor-man').forEach((a) => at(a, 0.2));
    const lines = [...svg.querySelectorAll('.messageLine0, .messageLine1')]
      .sort((a, b) => num(a, 'y1') - num(b, 'y1'));
    const texts = [...svg.querySelectorAll('.messageText')].sort((a, b) => num(a, 'y') - num(b, 'y'));
    const numbers = [...svg.querySelectorAll('.sequenceNumber')].sort((a, b) => num(a, 'y') - num(b, 'y'));
    const notes = [...svg.querySelectorAll('.note, .noteText')];
    const rects = [...svg.querySelectorAll('rect.rect')];
    const activations = [...svg.querySelectorAll('rect[class^="activation"]')];

    const step = 0.55, t0 = 0.6;
    const timeOfY = (y) => {
      // the time of the first message at or below y
      let k = lines.findIndex((l) => num(l, 'y1') >= y - 2);
      if (k < 0) k = lines.length;
      return t0 + k * step;
    };

    lines.forEach((l, k) => {
      const t = t0 + k * step;
      const x1 = num(l, 'x1'), x2 = num(l, 'x2'), y = num(l, 'y1');
      // solid lines draw from the sender; dashed replies keep their dash pattern and just fade
      if (l.classList.contains('messageLine0')) l.setAttribute('pathLength', '1');
      at(l, t);
      at(texts[k], t + 0.25);
      at(numbers[k], t);
      // a lost message (`--x`) ends in a cross: its packet dies before it gets there
      const lost = /cross/i.test(l.getAttribute('marker-end') || '');
      const packet = document.createElementNS(SVGNS, 'circle');
      packet.setAttribute('class', 'mm-packet' + (lost ? ' mm-lost' : l.classList.contains('messageLine1') ? ' mm-reply' : ''));
      packet.setAttribute('cx', x1);
      packet.setAttribute('cy', y);
      packet.setAttribute('r', 5);
      packet.style.setProperty('--dx', (x2 - x1) * (lost ? 0.72 : 1) + 'px');
      if (lost) l.classList.add('mm-lost-line');
      at(packet, t);
      l.parentNode.appendChild(packet);
    });
    notes.forEach((n) => at(n, timeOfY(centerY(n)) - 0.1));
    rects.forEach((r) => at(r, timeOfY(num(r, 'y')) - 0.2));
    activations.forEach((r) => at(r, timeOfY(num(r, 'y')) + 0.4));
    finish(holder, t0 + lines.length * step + 0.4);
  }

  function annotate(holder) {
    const svg = holder.querySelector('svg');
    if (!svg || holder.dataset.choreo) return;
    holder.dataset.choreo = '1';
    svg.style.overflow = 'visible';
    const kind = svg.getAttribute('aria-roledescription') || '';
    if (kind.startsWith('flowchart')) flowchart(holder, svg);
    else if (kind.startsWith('sequence')) sequence(holder, svg);
  }

  const slides = document.querySelector('.reveal .slides');
  if (!slides) return;
  slides.querySelectorAll('.mermaid-diagram').forEach(annotate);
  new MutationObserver((records) => {
    for (const r of records) {
      const holder = r.target.closest && r.target.closest('.mermaid-diagram');
      if (holder) annotate(holder);
    }
  }).observe(slides, { childList: true, subtree: true });
})();
