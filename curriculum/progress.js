'use strict';

const curriculum = (() => {
  const lessons = new Map([...foundationLessons, ...meaningLessons, ...freedomLessons, ...knowledgeLessons, ...capstoneLessons]
    .map(lesson => [lesson.id, lesson]));
  const modules = new Map(curriculumPlan.modules.map(module => [module.id, module]));
  const paths = new Map(curriculumPlan.paths.map(path => [path.id, path]));
  const lessonModules = new Map(curriculumPlan.modules.flatMap(module => module.lessons.map(id => [id, module])));
  const abilities = ['recognition', 'comprehension', 'application', 'evaluation', 'synthesis'];
  const prefix = 'grove-curriculum-v1:';

  function sequence(path) {
    if (!path?.capstone) return [];
    return [...curriculumPlan.foundations, ...path.modules].flatMap(id => modules.get(id).lessons).concat(path.capstone);
  }

  function makeProgress(storage, onSave) {
    const pending = new Map();
    const key = (id, field) => prefix + id + ':' + field;

    function read(id, field) {
      const name = key(id, field);
      if (pending.has(name)) return pending.get(name);
      try { return JSON.parse(storage.getItem(name)); }
      catch { return null; }
    }

    function write(id, field, value) {
      const name = key(id, field);
      try {
        storage.setItem(name, JSON.stringify(value));
        pending.delete(name);
      } catch {
        pending.set(name, value);
        return false;
      }
      onSave?.();
      return true;
    }

    function evidence(lesson) {
      const writing = read(lesson.id, 'writing');
      return abilities.flatMap(ability => {
        if (lesson.checks[ability]) {
          return read(lesson.id, ability)?.passed === true ? [ability] : [];
        }
        const criteria = lesson.review[ability];
        return writing?.text?.trim() && criteria?.every((_, index) => writing.review?.[ability]?.[index] === true)
          ? [ability] : [];
      });
    }

    function complete(id) {
      const lesson = lessons.get(id);
      return Boolean(lesson) && evidence(lesson).length === Object.keys(lesson.checks).length + Object.keys(lesson.review).length;
    }

    function missing(id) {
      return lessons.get(id).before.filter(dependency => !complete(dependency));
    }

    function next(ids) {
      const checked = new Set();

      function firstIncomplete(id) {
        if (checked.has(id)) return null;
        checked.add(id);
        for (const dependency of lessons.get(id).before) {
          const step = firstIncomplete(dependency);
          if (step) return step;
        }
        return complete(id) ? null : id;
      }

      for (const id of ids) {
        const step = firstIncomplete(id);
        if (step) return step;
      }
      return null;
    }

    return {
      read, write, evidence, complete, missing, next,
      answer(id, ability, index) {
        const option = lessons.get(id)?.checks[ability]?.[index + 1];
        if (!Number.isInteger(index) || index < 0 || !Array.isArray(option)) return null;
        const correct = option[2] === true;
        const passed = correct || read(id, ability)?.passed === true;
        return { correct, feedback: option[1], saved: write(id, ability, { index, passed }) };
      },
      draft(id, value) {
        const previous = read(id, 'writing');
        const review = previous?.text === value ? previous.review : {};
        return write(id, 'writing', { text: value, review });
      },
      review(id, text, marks) {
        const lesson = lessons.get(id);
        if (!lesson || !text.trim()) return false;
        const review = Object.fromEntries(Object.entries(lesson.review).map(([ability, criteria]) => [
          ability, criteria.map((_, index) => marks[ability]?.[index] === true)
        ]));
        return write(id, 'writing', { text, review });
      }
    };
  }

  return { lessons, modules, paths, lessonModules, abilities, sequence, makeProgress };
})();
