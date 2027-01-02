type Action = () => void | Promise<unknown>;

export const removalActions = ({ archive, remove }: { archive?: Action; remove?: Action }) => ({
    confirmText: 'Archive',
    danger: false,
    confirmDisabled: !archive,
    onConfirm: () => archive?.(),
    secondaryAction: { label: 'Delete', danger: true, disabled: !remove, onConfirm: () => remove?.() },
});

export const conversationRemovalDescription = 'Archiving keeps conversation history. Deleting removes the history and all board and task links.';
export const terminalRemovalDescription = 'Archiving keeps terminal scrollback. Deleting permanently removes it.';
