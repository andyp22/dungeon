// Spike: DM client bridges to a local WebSocket service; any client can answer a roll request card.
const ID = "dungeon-spike";

Hooks.once("init", () => {
  // Client scope lives in this browser's localStorage only. A world setting would be sent to players.
  game.settings.register(ID, "bridge", { scope: "client", config: false, type: Object, default: {} });
  game.settings.register(ID, "worldNote", { scope: "world", config: false, type: String, default: "" });
});

const state = { socket: null, opens: 0, closes: 0, pings: 0, lastPing: 0 };
globalThis.dungeonSpike = state;

function connect() {
  const { url, token } = game.settings.get(ID, "bridge");
  if (!url) return;
  const socket = new WebSocket(url);
  state.socket = socket;
  socket.addEventListener("open", () => {
    state.opens += 1;
    socket.send(JSON.stringify({ type: "hello", token, user: game.user.name }));
  });
  socket.addEventListener("message", (event) => {
    const message = JSON.parse(event.data);
    if (message.type === "ping") {
      state.pings += 1;
      state.lastPing = Date.now();
      socket.send(JSON.stringify({ type: "pong", n: message.n }));
    }
  });
  socket.addEventListener("close", () => {
    state.closes += 1;
    setTimeout(connect, 1000);
  });
}

Hooks.once("ready", () => {
  if (game.user.isGM) connect();
});

// A roll request is a chat message with flags; the button is added when each client renders it.
Hooks.on("renderChatMessageHTML", (message, html) => {
  const request = message.getFlag(ID, "request");
  if (!request) return;
  const actor = game.actors.get(request.actorId);
  if (!actor?.isOwner || game.user.isGM) return;
  const button = document.createElement("button");
  button.type = "button";
  button.dataset.spikeRoll = request.id;
  button.textContent = `Roll ${request.skill}`;
  button.addEventListener("click", () => actor.rollSkill(
    { skill: request.skill },
    { configure: false },
    { data: { [`flags.${ID}.result`]: { id: request.id } } },
  ));
  html.querySelector(".message-content").append(button);
});

Hooks.on("createChatMessage", (message) => {
  const result = message.getFlag(ID, "result");
  if (!result || !game.user.isGM || state.socket?.readyState !== WebSocket.OPEN) return;
  state.socket.send(JSON.stringify({
    type: "roll-result",
    id: result.id,
    total: message.rolls[0]?.total,
    formula: message.rolls[0]?.formula,
    by: message.author.name,
  }));
});
