import { hybridflowLinkOf, parseHybridflowLink } from 'kiao-worker/utils';
import type { HybridflowApi } from './api.js';
import type { Board, BoardWhole } from './model.js';
import { guard, type ToolResult } from '../tools-common.js';

/** Resolve a node link before any read or mutation, including when a caller also supplied a board. */
export function cardAddress(handle: string | undefined, id: string) {
    if (!id.startsWith('/')) {
        if (!handle) throw new Error('Supply handle with a card ID, or pass a full Hybridflow node link as id.');
        return { handle, id };
    }
    const target = parseHybridflowLink(id);
    if (!target?.flowNodeId) throw new Error('Expected a Hybridflow flow node link.');
    if (handle && handle !== target.board) throw new Error('The flow node link and board handle disagree.');
    return { handle: target.board, id: target.flowNodeId };
}

export function cardGuard<A extends { handle?: string; id: string }>(
    fn: (args: A & { handle: string }) => Promise<ToolResult>,
) {
    return guard(async (args: A) => fn({ ...args, ...cardAddress(args.handle, args.id) }));
}

/** Resolve an internal UUID before writing, so a lookup failure never obscures a completed write. */
export async function boardSlug(api: HybridflowApi, handle: string) {
    if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(handle)) return handle;
    const { boards } = await api.listBoards(true);
    return boards.find(board => board.id === handle)?.slug ?? handle;
}

export const linkedBoard = (board: Board) => ({ ...board, link: hybridflowLinkOf(board.slug) });
export const linkedNode = <T extends { id: string }>(slug: string, node: T) =>
    ({ ...node, link: hybridflowLinkOf(slug, node.id) });

export const linkedSnapshot = (snapshot: BoardWhole) => ({
    ...snapshot,
    board: linkedBoard(snapshot.board),
    flowNodes: snapshot.flowNodes.map(node => linkedNode(snapshot.board.slug, node)),
});
