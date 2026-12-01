// GUI process commands are available from the Tasks button in the footer.
const commands = ['Run', 'Stop', 'Resume', 'End', 'Again'];

export async function graphicalTaskCommand(click, bounds, command) {
  const index = commands.indexOf(command);
  if (index === -1) throw new Error('Unknown Tasks command ' + command);
  await click(bounds.x + 42, bounds.y + bounds.h - 18);
  await click(bounds.x + 38 + 64 * index, bounds.y + bounds.h - 50);
}

export const endGraphicalTask = (click, bounds) => graphicalTaskCommand(click, bounds, 'End');

export async function endWindowTask(click, bounds, runtime, id) {
  const slot = runtime.slots[id], client = runtime.bridge?.clients[id];
  if (slot.kind === 1 && client?.revision && client.generation === slot.generation) {
    await endGraphicalTask(click, bounds);
  } else {
    await click(bounds.x + 230, bounds.y + 48);
  }
}
