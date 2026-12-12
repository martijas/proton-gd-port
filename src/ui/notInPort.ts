// Buttons for parts of Geometry Dash the port doesn't have yet (the level
// editor, account-only features). They stay where the game puts them, so
// every screen looks like the game's, and pressing one says this rather than
// doing nothing.

/** The one message every such button shows. */
export const NOT_IN_PORT = "That feature isn't in this port yet.";

/** Shows NOT_IN_PORT. Call it from a dead-end button's press. */
export function notInPort(game: { say(text: string): void }): void {
  game.say(NOT_IN_PORT);
}
