'use strict';

const curriculumView = (() => {
  let storage;
  try { storage = window.localStorage; } catch { /* Practice remains available. */ }
  const progress = curriculum.makeProgress(storage, accounts.capture);
  const label = ability => ability[0].toUpperCase() + ability.slice(1);
  const pathHref = id => '#curriculum/path/' + id;
  function lessonHref(id, path, origin) {
    const params = new URLSearchParams();
    if (path) params.set('path', path.id);
    if (origin?.text) params.set('text', origin.text);
    return '#curriculum/lesson/' + id + (params.size ? '?' + params : '');
  }
  const lessonLink = (id, path, origin) => pathLink(curriculum.lessons.get(id).title, lessonHref(id, path, origin), 'lk');
  const el = pathElement;

  function list(tag, nodes, className) {
    const items = el(tag, '', className);
    for (const node of nodes) {
      const item = el('li');
      item.append(node);
      items.append(item);
    }
    return items;
  }

  function header(title, description, back) {
    const block = el('header', '', 'curriculum-header');
    if (back) block.append(pathLink(back[0], back[1], 'back-link'));
    block.append(el('h1', title), el('p', description, 'section-lede'));
    return block;
  }

  function panel(title, ...content) {
    const card = el('section', '', 'curriculum-panel');
    card.append(el('h2', title), ...content);
    return card;
  }

  function button(title, className = 'btn-ghost', type = 'button') {
    const node = el('button', title, className);
    node.type = type;
    return node;
  }

  function count(ids) {
    return ids.filter(progress.complete).length + ' of ' + ids.length + ' assessed';
  }

  function overview() {
    const page = el('div', '', 'curriculum-page');
    const top = header('Curriculum', 'Practice making and testing philosophical arguments, from your first question to a defended position.');
    top.append(pathLink('View the Tree roadmap', '#tree/roadmap', 'lk'));
    const cards = el('div', '', 'curriculum-grid');
    const planned = el('div', '', 'curriculum-grid');
    for (const path of curriculumPlan.paths) {
      const ids = curriculum.sequence(path);
      const card = pathLink('', pathHref(path.id), 'curriculum-path-card');
      if (path.art) {
        const image = el('img');
        image.src = 'path-art/' + path.art + '.webp';
        image.alt = '';
        image.loading = 'lazy';
        card.append(image);
      }
      card.append(el('h3', path.title), el('p', path.objective),
        el('span', ids.length ? count(ids) : 'Outline', 'curriculum-meta'));
      (ids.length ? cards : planned).append(card);
    }
    page.append(top, el('h2', 'Start a learning path'), cards, el('h2', 'Planned learning paths'), planned,
      pathLink('Browse guided readings', '#paths', 'lk'));
    return page;
  }

  function roadmap() {
    const page = el('div', '', 'curriculum-page curriculum-roadmap');
    const top = header('Learning roadmap', 'Prerequisites guide the order of study. Open any lesson, even if you are still working through its prerequisites.', ['The Tree', '#tree']);
    const active = curriculum.paths.get(progress.read('settings', 'path'));
    const path = active?.capstone ? active : curriculumPlan.paths[0];
    const next = progress.next(curriculum.sequence(path));
    top.append(next ? pathLink('Recommended lesson · ' + curriculum.lessons.get(next).title, lessonHref(next, path), 'btn') : pathLink('Choose a path', '#curriculum', 'btn'));
    page.append(top);
    curriculumPlan.levels.forEach(([name, objective], index) => {
      const level = index + 1;
      const section = panel('Level ' + level + ' · ' + name, el('p', objective));
      const modules = curriculumPlan.modules.filter(module => module.level === level);
      for (const module of modules) {
        const group = el('div', '', 'curriculum-roadmap-module');
        const entries = module.lessons.map(id => {
          const lesson = curriculum.lessons.get(id);
          const row = el('div', '', 'curriculum-roadmap-row');
          row.append(lessonLink(id));
          if (lesson.before.length) {
            const links = el('div', '', 'curriculum-requirements');
            links.append(el('span', 'Prerequisites', 'curriculum-meta'),
              list('ul', lesson.before.map(dependency => lessonLink(dependency))));
            row.append(links);
          }
          return row;
        });
        group.append(el('h3', module.title), list('ul', entries, 'curriculum-rows'));
        section.append(group);
      }
      page.append(section);
    });
    page.append(pathLink('See all learning paths', '#curriculum', 'lk'));
    return page;
  }

  function pathPage(path) {
    const page = el('div', '', 'curriculum-page');
    const heading = header(path.title, path.objective, ['Curriculum', '#curriculum']);
    page.append(heading);
    if (!path.capstone) {
      page.append(panel('Path outline', el('p', 'This path is in development. You can explore its starting point now.'),
        pathLink(path.entry[0], path.entry[1], 'lk')),
      panel('Recommended preparation', list('ul', path.before.map(id => lessonLink(id)))),
      panel('Milestone', el('p', path.milestone)), panel('Synthesis goal', el('p', path.project)));
      return page;
    }

    progress.write('settings', 'path', path.id);
    const ids = curriculum.sequence(path);
    const next = progress.next(ids);
    heading.append(el('p', count(ids), 'curriculum-meta'),
      next ? pathLink('Study ' + curriculum.lessons.get(next).title, lessonHref(next, path), 'btn')
        : el('p', 'You have assessment evidence for every lesson in this path.', 'curriculum-meta'));
    const evidence = el('dl', '', 'curriculum-evidence');
    for (const ability of curriculum.abilities) {
      const eligible = ids.filter(id => {
        const lesson = curriculum.lessons.get(id);
        return lesson.checks[ability] || lesson.review[ability];
      });
      const earned = eligible.filter(id => progress.evidence(curriculum.lessons.get(id)).includes(ability)).length;
      const item = el('div');
      item.append(el('dt', label(ability)), el('dd', earned + '/' + eligible.length));
      evidence.append(item);
    }
    page.append(panel('Assessment evidence', evidence,
      el('p', 'Recognition and application use answer feedback. Comprehension, evaluation, and synthesis use your own review against a rubric.', 'curriculum-meta')));

    for (const id of [...curriculumPlan.foundations, ...path.modules]) {
      const module = curriculum.modules.get(id);
      const milestone = path.milestones[path.modules.indexOf(id)];
      const [levelTitle, levelObjective] = curriculumPlan.levels[module.level - 1];
      page.append(panel(module.title, el('p', 'Level ' + module.level + ' · ' + levelTitle, 'curriculum-meta'),
        el('p', milestone || levelObjective),
        list('ol', module.lessons.map(lessonId => {
          const line = el('div', '', 'curriculum-row');
          line.append(lessonLink(lessonId, path), el('span', progress.complete(lessonId) ? 'Assessed' : '', 'curriculum-meta'));
          return line;
        }), 'curriculum-rows')));
    }
    page.append(panel('Capstone seminar', el('p', curriculum.lessons.get(path.capstone).objective), lessonLink(path.capstone, path)));
    return page;
  }

  function savedMessage(saved) {
    return saved ? 'Saved on this device.' : 'Browser storage is unavailable. Your work will last until you reload.';
  }

  function responseField(lesson, field, prompt, onInput) {
    const node = el('div', '', 'curriculum-response');
    const input = el('textarea');
    input.id = 'curriculum-' + field;
    input.rows = 4;
    input.maxLength = 20000;
    if (field !== 'writing') input.value = progress.read(lesson.id, field) || '';
    const description = el('label', prompt);
    description.htmlFor = input.id;
    const status = el('p', '', 'curriculum-meta');
    status.setAttribute('role', 'status');
    input.addEventListener('input', () => {
      const saved = onInput ? onInput(input.value) : progress.write(lesson.id, field, input.value);
      const message = savedMessage(saved);
      if (status.textContent !== message) status.textContent = message;
    });
    node.append(description, input, status);
    return { node, input, status };
  }

  function check(lesson, ability, refresh) {
    const [prompt, ...options] = lesson.checks[ability];
    const form = el('form', '', 'curriculum-check');
    const fieldset = el('fieldset');
    fieldset.append(el('legend', prompt));
    const previous = progress.read(lesson.id, ability);
    options.forEach(([text], index) => {
      const choice = el('label', '', 'curriculum-choice');
      const input = el('input');
      input.type = 'radio';
      input.name = ability;
      input.value = index;
      input.required = true;
      input.checked = previous?.index === index;
      choice.append(input, el('span', text));
      fieldset.append(choice);
    });
    const status = el('p', '', 'curriculum-feedback');
    status.setAttribute('role', 'status');
    const message = (correct, feedback) => {
      status.textContent = (correct ? 'Correct. ' : 'Try another answer. ') + feedback;
      status.dataset.correct = String(correct);
    };
    if (options[previous?.index]) {
      const [, feedback, correct] = options[previous.index];
      message(correct, feedback);
    }
    form.addEventListener('submit', event => {
      event.preventDefault();
      const index = Number(new FormData(form).get(ability));
      const result = progress.answer(lesson.id, ability, index);
      if (!result) return;
      message(result.correct, result.feedback);
      if (!result.saved) status.append(' ' + savedMessage(false));
      refresh();
    });
    form.append(el('h3', label(ability)), fieldset, button('Check answer', 'btn-ghost', 'submit'), status);
    return form;
  }

  function writingExercise(lesson, refresh) {
    const previous = progress.read(lesson.id, 'writing');
    const detail = el('details', '', 'curriculum-disclosure');
    const form = el('form', '', 'curriculum-rubric');
    const marks = {};
    const { node, input, status } = responseField(lesson, 'writing', lesson.writing, value => {
      for (const fields of Object.values(marks)) for (const field of fields) field.checked = false;
      const saved = progress.draft(lesson.id, value);
      refresh();
      return saved;
    });
    input.value = previous?.text || '';
    for (const [ability, criteria] of Object.entries(lesson.review)) {
      const fieldset = el('fieldset');
      fieldset.append(el('legend', label(ability)));
      marks[ability] = criteria.map((criterion, index) => {
        const row = el('label', '', 'curriculum-choice');
        const checkbox = el('input');
        checkbox.type = 'checkbox';
        checkbox.checked = previous?.review?.[ability]?.[index] === true;
        row.append(checkbox, el('span', criterion));
        fieldset.append(row);
        return checkbox;
      });
      form.append(fieldset);
    }
    const reviewStatus = el('p', '', 'curriculum-feedback');
    reviewStatus.setAttribute('role', 'status');
    form.addEventListener('submit', event => {
      event.preventDefault();
      if (!input.value.trim()) {
        status.textContent = 'Write a response before saving your review.';
        input.focus();
        return;
      }
      const results = Object.fromEntries(Object.entries(marks).map(([ability, fields]) => [ability, fields.map(field => field.checked)]));
      const saved = progress.review(lesson.id, input.value, results);
      reviewStatus.textContent = savedMessage(saved);
      refresh();
    });
    form.append(button('Save self-review', 'btn-ghost', 'submit'), reviewStatus);
    detail.open = Boolean(previous?.review && Object.keys(previous.review).length);
    const sample = el('details', '', 'curriculum-disclosure');
    sample.append(el('summary', 'Compare a worked response'), el('p', lesson.model));
    detail.append(el('summary', 'Review your reasoning'), el('p', 'Check each criterion your response meets. Different conclusions can meet the same criteria.'), sample, form);
    return panel('Write and review', node, detail);
  }

  function lessonPage(lesson, options, origin) {
    let path = curriculum.paths.get(options.get('path'));
    if (!curriculum.sequence(path).includes(lesson.id)) {
      path = curriculumPlan.paths.find(candidate => curriculum.sequence(candidate).includes(lesson.id));
    }
    progress.write('settings', 'path', path.id);
    const ids = curriculum.sequence(path);
    const module = curriculum.lessonModules.get(lesson.id);
    const [level] = curriculumPlan.levels[module.level - 1];
    const part = module.lessons.indexOf(lesson.id) + 1;
    const page = el('article', '', 'curriculum-page curriculum-lesson');
    const pathBack = [path.title, pathHref(path.id)];
    const top = header(lesson.title, lesson.objective, origin ? [origin.label, origin.href] : pathBack);
    if (origin) top.append(pathLink(pathBack[0], pathBack[1], 'lk'));
    top.append(el('p', 'Level ' + module.level + ' · ' + level + ' / ' + module.title
      + (module.level < 5 ? ' · Lesson ' + part + ' of ' + module.lessons.length : ''), 'curriculum-meta'));
    const prereqs = el('ul', '', 'curriculum-rows');
    const evidence = el('ul', '', 'curriculum-evidence');
    const next = el('nav', '', 'curriculum-next');
    next.setAttribute('aria-label', 'Continue learning');
    const availability = el('p', '', 'curriculum-meta');

    function refresh() {
      const missing = progress.missing(lesson.id);
      availability.textContent = missing.length ? 'You can continue now or review the material below first.' : 'You have assessment evidence for all direct prerequisites.';
      prereqs.replaceChildren(...lesson.before.map(id => {
        const item = el('li', '', 'curriculum-row');
        item.append(lessonLink(id, path, origin), el('span', missing.includes(id) ? 'Suggested review' : 'Assessed', 'curriculum-meta'));
        return item;
      }));
      const earned = progress.evidence(lesson);
      evidence.replaceChildren(...curriculum.abilities.map(ability => {
        const assessed = lesson.checks[ability] || lesson.review[ability];
        const status = assessed ? earned.includes(ability) ? 'Recorded' : 'To practice' : 'In a capstone';
        const item = el('li');
        item.append(el('strong', label(ability)), el('span', status, 'curriculum-meta'));
        return item;
      }));
      const recommendation = progress.next(ids);
      const following = ids[ids.indexOf(lesson.id) + 1];
      const links = [];
      if (recommendation && recommendation !== lesson.id && recommendation !== following) {
        links.push(pathLink('Recommended · ' + curriculum.lessons.get(recommendation).title, lessonHref(recommendation, path, origin), 'lk'));
      }
      if (following) links.push(pathLink('Next · ' + curriculum.lessons.get(following).title, lessonHref(following, path, origin), 'btn'));
      else links.push(pathLink('Return to learning path', pathHref(path.id), 'btn'));
      next.replaceChildren(...links);
    }

    page.append(top);
    if (lesson.before.length) page.append(panel('Prerequisites', availability, prereqs));
    page.append(panel(lesson.problem, responseField(lesson, 'initial', lesson.initial).node));
    const reading = el('div', '', 'curriculum-reading');
    for (const [title, text] of lesson.sections) reading.append(panel(title, el('p', text)));
    if (lesson.quote) {
      const figure = el('figure', '', 'curriculum-quote');
      figure.append(el('blockquote', lesson.quote[0]), el('figcaption', lesson.quote[1]));
      reading.append(figure);
    }
    if (lesson.argument) {
      const { premises, assumption, conclusion } = lesson.argument;
      reading.append(panel('Reconstruct the argument', list('ol', premises, 'curriculum-premises'),
        el('h3', 'Assumption to test'), el('p', assumption), el('h3', 'Conclusion'), el('p', conclusion)));
    }
    if (lesson.example) reading.append(panel('Try a case', el('p', lesson.example)));
    if (lesson.objection) reading.append(panel('Objection and reply', el('h3', 'Objection'), el('p', lesson.objection), el('h3', 'Reply'), el('p', lesson.response)));
    page.append(reading);
    if (lesson.perspective) page.append(perspectiveExercise.render(lesson.perspective, 'curriculum'));
    page.append(panel('Check your understanding', ...Object.keys(lesson.checks).map(ability => check(lesson, ability, refresh))),
      writingExercise(lesson, refresh));
    const initial = progress.read(lesson.id, 'initial');
    const first = el('blockquote', initial || '', 'curriculum-first-answer');
    first.hidden = !initial?.trim();
    page.querySelector('#curriculum-initial').addEventListener('input', event => {
      first.textContent = event.target.value;
      first.hidden = !event.target.value.trim();
    });
    page.append(panel('Reconsider your first position', first, responseField(lesson, 'revisit', lesson.revisit).node),
      panel('Assessment evidence', evidence, el('p', 'Written abilities are based on your saved self-review.', 'curriculum-meta')));
    const sources = lesson.sources.map(([id, focus]) => {
      const [kind, title, href] = curriculumSources[id];
      const source = el('div');
      source.append(el('span', kind, 'curriculum-meta'), pathSource(title, href), el('p', focus));
      return source;
    });
    page.append(panel('Read the sources', list('ul', sources, 'curriculum-sources')), next);
    refresh();
    return page;
  }

  function resolve(hash) {
    if (hash === 'curriculum') return { kind: 'overview' };
    const match = /^curriculum\/(lesson|path)\/([a-z-]+)$/.exec(hash);
    if (!match) return null;
    const [, kind, id] = match;
    const item = (kind === 'lesson' ? curriculum.lessons : curriculum.paths).get(id);
    return item ? { kind, item } : null;
  }

  function render(route, options, origin) {
    const page = route.kind === 'lesson' ? lessonPage(route.item, options, origin)
      : route.kind === 'path' ? pathPage(route.item) : overview();
    get('curriculum').replaceChildren(page);
    return page.querySelector('h1');
  }

  function renderRoadmap() {
    const page = roadmap();
    get('tree').replaceChildren(page);
    return page.querySelector('h1');
  }

  function treeStudies(id) {
    const ids = curriculumPlan.tree[id];
    if (!ids) return [];
    const links = ids.map(lessonId => {
      const row = el('div', '', 'curriculum-tree-study');
      row.append(lessonLink(lessonId));
      const before = curriculum.lessons.get(lessonId).before;
      if (before.length) row.append(el('span', 'Prerequisites', 'curriculum-meta'), list('ul', before.map(dependency => lessonLink(dependency))));
      return row;
    });
    return [el('h3', 'Curriculum lessons'), list('ul', links, 'sheet-links curriculum-tree-links')];
  }

  return { resolve, render, renderRoadmap, treeStudies };
})();
