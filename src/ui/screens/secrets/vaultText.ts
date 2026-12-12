// Extracted from the 2.209 decompile by a one-off script; see vault.ts.
// The Vault's lines: what the keeper says when nothing matches, and the
// short conversations ("threads") he wanders into.
// [2209 SecretLayer::getBasicMessage, SecretLayer::getThreadMessage]

/** One line per index; the index walks up by one per message and wraps at 30. [2209 SecretLayer::getBasicMessage] */
export const VAULT_BASIC: readonly string[] = [
  "How did you get in here?!",
  "What are you poking around for?",
  "Don't you have better things to do?",
  "There is no spoon",
  "Go away!",
  "I should have hid this room better...",
  "You're not supposed to be in here...",
  "RubRub won't like this...",
  "zzzZZZZ...",
  "Don't touch that!",
  "Why U touch my stuff?",
  "RubRub better not find you in here...",
  "Can't you just leave?",
  "This is not the room you are looking for...",
  "Sneaky sneaky...",
  "It's my precious...",
  "You shall not pass!",
  "Don't push the button!",
  "You're gonna get me in trouble...",
  "This is getting ridiculus...",
  "Go collect some stars",
  "Maybe there are new levels?",
  "Just, stop bothering me",
  "I'm gonna stop talking",
  "...",
  "......",
  "GAH!",
  "You're hopeless...",
  "Really, still here?",
  "Fine, press the button",
];

/** Each thread's lines in order, by its tag. The last line ends the thread. [2209 SecretLayer::getThreadMessage] */
export const VAULT_THREADS: Readonly<Record<number, readonly string[]>> = {
  6: ["You're here for my gold, aren't you?", "I had a secret coin once", "It was so beautiful", "I called it 'Sparky'"],
  7: ["Don't tell RubRub, but I stole an icon", "He will never notice...", "I hid it with my name as the password", "Muahahaha!"],
  8: ["You want a hint... don't you?", "I've hidden a password in the game", "I won't tell you where it is...", "It's definitely not on the support page."],
  9: ["I like the new Robot mode", "I even have my own Robot", "RubRub gave it to me as a present", "No, I won't give you a hint...", "I said no...", "You will have to ask RubRub..."],
  10: ["Ok, I will give you a hint.", "Without it, I'm dead.", "If I'm not, then I'm behind.", "What am I?", "That didn't go very well..."],
  11: ["So you met the GateKeeper...", "I heard he made fun of me", "Made fun of 'Sparky'...", "...", "Like he has a better name", "What does 'Glubfub' mean anyway?", "I mean... oh no...", "I DIDNT TELL YOU ANYTHING!"],
  13: ["Why are you still here?", "You're so stubborn", "Stubborn as a Fox...", "wait, that's not right", "Gah, I forgot the word", "Those animals that are stubborn", "Nevermind..."],
  // Line 0 falls through into line 1 in the game, so this line shows twice
  // and "I have to admit" never does. [2209 SecretLayer::getThreadMessage case 0xe @ 00b56570]
  14: ["It does get lonely sometimes", "It does get lonely sometimes", "It's so quiet...", "Except for the annoying music", "Just keeps looping", "Over and over and over", "It never ends", "It doesn't have an end", "...no ending", "That's like 5 hints"],
  15: ["There's a trail hidden somewhere", "But RubRub didn't tell me where", "...or what the password is", "You will have to ask him", "Fly, you fool!", "...or use the force", "Whichever comes first", "Sneaky hobbitses...", "Gryffindor!"],
  16: ["Secrets secrets secrets...", "It's hard to keep track of", "makes me feel Lost...", "Maybe we are in a twilight zone?", "Reminds me of a book I read", "The pages were weird", "Page one was page two", "Page three was page six", "Made it really hard to read"],
  17: ["I don't feel good about this...", "RubRub will be back soon", "...unless he's already here", "Watching, waiting, lurking...", "He knows every move I make", "Every move YOU make", "But maybe you can stop him?", "Maybe you are the key?"],
  19: ["What is the hardest Demon?", "...", "Even harder than Extreme Demons", "There must be more"],
  101: ["So... whats up?", "The back button is in the corner.", "Ready to leave yet?", "Whenever you're ready...", "Fine, I can wait."],
  102: ["I have an idea for a gamemode", "You play as a cube", "that can jump", "...and there are spikes", "nevermind..."],
  103: ["Look behind you!", "I thought I saw something", "Maybe it's just my imagination", "Or was it?", "DUN DUN DUN!"],
  104: ["Don't you get tired of clicking?", "I mean, isn't it boring?", "Click click click", "Is that all you do?"],
  105: ["I heard a joke the other day", "Two cubes walk into a bar", "wait... did they walk or slide?", "I don't think cubes can walk", "Nevermind..."],
  120: ["Are you always like this?", "I mean, what's the point?", "Let me guess, you're gonna push the button?", "What a surprise..."],
  121: ["Roses are red", "Violets are blue", "Click the back button", "So I get rid of you"],
};
