function relevant(path) {
  return (
    /^(src|server|desktop)\/.*\.(html|js|mjs|cjs|css)$/.test(path) &&
    !/^src\/(vendor\/|onboarding(?:-model)?\.(?:js|css)$)/.test(path)
  );
}

export function checkTourPolicy({
  files,
  before,
  after,
  pages,
  exceptions = [],
  previousExceptions = [],
}) {
  const errors = [];
  const affected = files.filter(relevant);
  const pageSet = new Set(pages);
  const changedPages = new Set();
  for (const guide of after) {
    const previous = before.find((g) => g.id === guide.id);
    const existing = new Set((previous?.steps || []).map((step) => JSON.stringify(step)));
    for (const step of guide.steps) {
      if (!existing.has(JSON.stringify(step)) && step.title?.trim() && step.text?.trim() && step.target) {
        if (pageSet.has(step.page)) changedPages.add(step.page);
      }
    }
  }

  const exempt = new Set();
  if (!Array.isArray(exceptions) || !Array.isArray(previousExceptions)) {
    return ['O registro de exceções deve ser uma lista JSON.'];
  }
  if (
    previousExceptions.length > exceptions.length ||
    previousExceptions.some((entry, i) => JSON.stringify(entry) !== JSON.stringify(exceptions[i]))
  ) {
    errors.push('O histórico de exceções não pode ser alterado nem apagado.');
  }
  for (const entry of exceptions.slice(previousExceptions.length)) {
    if (!Array.isArray(entry?.files) || !entry.files.length || (entry.reason || '').trim().length < 30) {
      errors.push('Justifique a exceção em pelo menos 30 caracteres e indique os arquivos exatos.');
      continue;
    }
    for (const path of entry.files) {
      if (!affected.includes(path) || exempt.has(path)) {
        errors.push('Exceção inválida, duplicada ou sem alteração funcional: ' + path);
      } else {
        exempt.add(path);
      }
    }
  }
  for (const path of affected) {
    if (exempt.has(path)) continue;
    const modulePage = path.startsWith('src/')
      ? path.slice(4).replace(/\.(js|mjs|cjs|css)$/, '.html')
      : null;
    const covered = pageSet.has(modulePage) ? changedPages.has(modulePage) : changedPages.size > 0;
    if (!covered) {
      errors.push(
        path +
          ': amplie o guia de ' +
          (pageSet.has(modulePage) ? modulePage : 'um fluxo afetado') +
          ' ou registre uma exceção específica em docs/onboarding-exceptions.json.',
      );
    }
  }
  return errors;
}
