'use strict';

/** An error whose message (in Arabic) is safe to show to the player. */
class GameError extends Error {}

function fail(message) {
  throw new GameError(message);
}

module.exports = { GameError, fail };
