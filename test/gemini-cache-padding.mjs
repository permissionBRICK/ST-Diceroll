import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../index.js', import.meta.url), 'utf8')
    .replace(/^import [\s\S]*? from ['"][^'"]+['"];\n/gm, '')
    .replace('export { init };', '');

// Runs one steered turn and returns the option instruction and the injected direction.
async function steeredTurn({ model, settings = {} }) {
    const injected = {};
    const sandbox = {
        console, structuredClone, $: () => ({ remove() {} }),
        chat: [{ is_user: true, mes: 'Hello' }], chat_metadata: {},
        extension_settings: { 'ST-Diceroll': { enabled: true, notify: false, ...settings } },
        extension_prompt_types: { IN_CHAT: 1 }, extension_prompt_roles: { USER: 1, SYSTEM: 0 },
        main_api: 'openai', oai_settings: {}, getChatCompletionModel: () => model,
        saveMetadataDebounced() {}, saveSettingsDebounced() {},
        setExtensionPrompt(id, value) { injected[id] = value || injected[id]; },
        substituteParams: text => text.replaceAll('{{char}}', 'Lila'),
        toastr: { warning() {}, info() {} },
        generateQuietPrompt: async () => JSON.stringify({ options: [{ text: 'The lantern goes out', probability: 70 }, { text: 'Nothing happens', probability: 30 }] }),
    };
    vm.createContext(sandbox);
    vm.runInContext(source, sandbox);
    await sandbox.dicerollGenerateInterceptor(sandbox.chat, 0, () => {}, 'normal');
    return {
        instruction: injected.diceroll_options_request,
        direction: injected.diceroll_direction,
        stored: sandbox.chat_metadata.diceroll.direction,
    };
}

// On Gemini the steered reply must be at least as long as the option request before it.
for (const model of ['google/gemini-4-carbon', 'google/gemini-4-argon']) {
    const turn = await steeredTurn({ model });
    assert.ok(turn.direction.startsWith(turn.stored), model);
    assert.ok(turn.direction.length >= turn.instruction.length * 1.15, `${model}: ${turn.direction.length} < ${turn.instruction.length}`);
    assert.ok(turn.direction.endsWith('.]'), model);
    // The roll record and debug view keep the direction as written.
    assert.ok(!turn.stored.includes('Let it unfold'), model);
}

// A short custom template (the NAS case: 17 words against a 146-word option prompt) is padded too.
const short = await steeredTurn({ model: 'google/gemini-4-carbon', settings: { directionTemplate: '[Story direction: {{outcome}}\nContinue the roleplay from the last message.]' } });
assert.ok(short.direction.length >= short.instruction.length * 1.15);

// An option prompt longer than all padding sentences together still gets enough padding.
const long = await steeredTurn({ model: 'google/gemini-4-carbon', settings: { optionsPrompt: 'List {{min}} to {{max}} options. '.repeat(120) } });
assert.ok(long.direction.length >= long.instruction.length * 1.15);

// A direction already longer than the option instruction stays as it is.
const longTemplate = '[Story direction: {{outcome}}. ' + 'Continue naturally. '.repeat(80) + ']';
const unpadded = await steeredTurn({ model: 'google/gemini-4-carbon', settings: { directionTemplate: longTemplate } });
assert.equal(unpadded.direction, unpadded.stored);

// Other providers cache by prefix, so their direction is never padded.
for (const model of ['z-ai/glm-5.3', 'anthropic/claude-sonnet-5.5', 'meta/muse-wonder']) {
    const turn = await steeredTurn({ model });
    assert.equal(turn.direction, turn.stored, model);
}

console.log('gemini-cache-padding: ok');
