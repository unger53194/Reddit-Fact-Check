const $ = (id) => document.getElementById(id);
const status = (msg, ok) => {
  const s = $('status');
  s.textContent = msg;
  s.className = ok === true ? 'ok' : ok === false ? 'bad' : '';
};

chrome.storage.local.get(['apiKey', 'model', 'auto'], (s) => {
  $('apiKey').value = s.apiKey || '';
  $('model').value = s.model || 'claude-sonnet-5-5';
  $('auto').checked = !!s.auto;
});

function save() {
  return chrome.storage.local.set({
    apiKey: $('apiKey').value.trim(),
    model: $('model').value,
    auto: $('auto').checked
  });
}

$('save').addEventListener('click', async () => {
  await save();
  status('Saved.', true);
});

$('test').addEventListener('click', async () => {
  await save();
  status('Testing… (a few seconds)');
  chrome.runtime.sendMessage(
    {
      type: 'check',
      id: 'test',
      noCache: true,
      text: 'The Eiffel Tower is located in Berlin, Germany.',
      context: { title: 'Famous landmarks', subreddit: '', postText: '', parent: '' }
    },
    (resp) => {
      if (chrome.runtime.lastError) return status(chrome.runtime.lastError.message, false);
      if (!resp || !resp.ok) return status('Failed: ' + ((resp && resp.error) || 'unknown error'), false);
      const r = resp.result;
      status(`Works. Test verdict: ${r.verdict} (expected not_factual).\n${r.summary}`, r.verdict === 'not_factual');
    }
  );
});

$('clear').addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: 'clearCache' }, (resp) => {
    status(`Cleared ${resp && resp.cleared != null ? resp.cleared : 0} saved results.`, true);
  });
});
