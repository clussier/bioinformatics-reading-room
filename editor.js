(() => {
  "use strict";
  const panel = document.querySelector("#panel"),
    repo = "https://api.github.com/repos/clussier/reading-room-worker";
  const path = repo + "/contents/state/lexicon.json";
  panel.innerHTML = `<p>Use a <a target="_blank" rel="noopener noreferrer" href="https://github.com/settings/personal-access-tokens/new?name=Reading%20Room&contents=write">fine-grained GitHub token</a> for reading-room-worker only, with Contents read and write. Keys stay in this tab until sign out or reload.</p>
<input type="password" autocomplete="off" placeholder="GitHub token" aria-label="GitHub token"><button>Sign in</button><p role="status"></p>`;
  const status = panel.querySelector("p[role]");
  async function request(url, headers, body, method = "POST") {
    const r = await fetch(url, {
      headers,
      redirect: "error",
      cache: "no-store",
      ...(body ? { method, body: JSON.stringify(body) } : {}),
    });
    if (!r.ok)
      throw Error(
        (url.startsWith(repo) ? "GitHub" : "Claude") +
          " " +
          r.status +
          (r.status === 409
            ? " · Reload before editing again."
            : " · Check your key and permissions."),
      );
    return r.json();
  }
  function action(button, fn) {
    button.onclick = async () => {
      button.disabled = true;
      status.textContent = "Working…";
      try {
        await fn();
      } catch (e) {
        status.textContent = e.message;
      } finally {
        button.disabled = false;
      }
    };
  }
  const valid = (terms) =>
    Array.isArray(terms) &&
    terms.length > 0 &&
    terms.length <= 80 &&
    terms.every(
      (t) =>
        typeof t === "string" &&
        /^[-\p{L}\p{N} .+\/]{2,80}$/u.test(t) &&
        t.trim(),
    );
  action(panel.querySelector("button"), async () => {
    const input = panel.querySelector("input"),
      headers = {
        Authorization: "Bearer " + input.value.trim(),
        "Content-Type": "application/json",
      };
    input.value = "";
    const info = await request(repo, headers);
    if (!info.permissions?.push) throw Error("Editor access required.");
    const file = await request(path, headers);
    let sha = file.sha,
      policy = JSON.parse(
        new TextDecoder().decode(
          Uint8Array.from(atob(file.content), (c) => c.charCodeAt(0)),
        ),
      );
    panel.innerHTML = `<button id="logout">Sign out</button><h3>Search lexicon</h3>
 <p>One phrase per line. Any phrase qualifies. Direct citations to the seed papers also qualify. Changes affect future searches.</p>
 <textarea aria-label="Search phrases" rows="8"></textarea><button id="save">Save lexicon</button>
 <h3>Discuss with Claude</h3><p>Claude receives the draft phrases and this conversation. Requests use your Anthropic account and may incur charges.</p>
 <input type="password" autocomplete="off" aria-label="Anthropic API key" placeholder="Anthropic API key">
 <div id="chat"></div><textarea aria-label="Message to Claude" rows="3" placeholder="Which phrases would narrow this to clinical phenotyping?"></textarea>
 <button id="ask">Ask Claude</button> <button id="apply" hidden>Use proposed phrases in draft</button>`;
    panel.append(status);
    status.textContent = "Signed in as an editor.";
    document.querySelector("#editor summary").textContent = "Edit collection";
    const [draft, prompt] = panel.querySelectorAll("textarea"),
      key = panel.querySelector("input");
    const get = (id) => panel.querySelector("#" + id);
    const terms = () => [
      ...new Set(
        draft.value
          .split("\n")
          .map((t) => t.trim())
          .filter(Boolean),
      ),
    ];
    draft.value = policy.terms.join("\n");
    get("logout").onclick = () => location.reload();
    async function save(next) {
      const content = btoa(
        Array.from(
          new TextEncoder().encode(JSON.stringify(next, null, 2) + "\n"),
          (x) => String.fromCharCode(x),
        ).join(""),
      );
      const result = await request(
        path,
        headers,
        {
          message: "Update reading room selection",
          sha,
          content,
          branch: "main",
        },
        "PUT",
      );
      sha = result.content.sha;
      policy = next;
      status.textContent =
        "Saved. Public changes take a few minutes. New phrases apply at the next scan.";
    }
    action(get("save"), async () => {
      if (!valid(terms()))
        throw Error(
          "Use 1 to 80 phrases of 2 to 80 characters. Use letters, numbers, spaces, +, /, dots or hyphens.",
        );
      await save({ ...policy, terms: terms() });
    });
    let proposal, model;
    const history = [];
    action(get("ask"), async () => {
      if (!prompt.value.trim() || !key.value.trim())
        throw Error("Enter your API key and a question.");
      const headers = {
        "x-api-key": key.value.trim(),
        "anthropic-version": "2023-06-01",
        "anthropic-dangerous-direct-browser-access": "true",
        "content-type": "application/json",
      };
      const base = "https://api.anthropic.com/v1/";
      model ??= (await request(base + "models", headers)).data.find((m) =>
        m.id.includes("sonnet"),
      )?.id;
      if (!model) throw Error("No Sonnet model available for this key.");
      const question = prompt.value;
      const user = {
        role: "user",
        content: JSON.stringify({ draft: terms(), question }),
      };
      const r = await request(base + "messages", headers, {
        model,
        max_tokens: 3000,
        system:
          "Help curate bioinformatics search phrases. Return only JSON with answer (plain text) and terms (full proposed list or null for discussion). Limit to 80 literal phrases, 2-80 characters each, letters numbers spaces hyphens dots + / only. Explain tradeoffs.",
        messages: [...history, user],
      });
      const raw = r.content.find((x) => x.type === "text")?.text || "";
      let result;
      try {
        result = JSON.parse(
          raw.replace(/^\x60{3}(json)?|\x60{3}$/g, "").trim(),
        );
      } catch {
        result = { answer: raw };
      }
      history.push(user, { role: "assistant", content: raw });
      proposal = valid(result.terms) ? result.terms : null;
      const line = document.createElement("p");
      line.textContent =
        "You · " +
        question +
        "\nClaude · " +
        result.answer +
        (proposal
          ? "\nAdd · " +
            proposal.filter((t) => !terms().includes(t)).join(", ") +
            "\nRemove · " +
            terms()
              .filter((t) => !proposal.includes(t))
              .join(", ")
          : "");
      get("chat").append(line);
      get("apply").hidden = !proposal;
      prompt.value = "";
      status.textContent = "No saved changes.";
    });
    get("apply").onclick = () => {
      draft.value = proposal.join("\n");
      get("apply").hidden = true;
      draft.focus();
      status.textContent = "Review the draft and save to activate.";
    };
    for (const article of document.querySelectorAll("article")) {
      const id = article.dataset.key;
      if (policy.excluded.includes(id)) {
        article.remove();
        continue;
      }
      const button = document.createElement("button");
      button.textContent = "Remove paper";
      article.append(button);
      action(button, async () => {
        if (
          !confirm(
            "Remove from the website and Claude, and exclude from future scans?\n" +
              article.querySelector("h2").textContent,
          )
        ) {
          status.textContent = "Cancelled";
          return;
        }
        try {
          await save({ ...policy, excluded: [...policy.excluded, id] });
        } catch (e) {
          alert(e.message);
          throw e;
        }
        article.remove();
        filter();
      });
    }
    filter();
  });
})();
