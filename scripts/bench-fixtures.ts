function mulberry32(seed: number): () => number {
    let state = seed >>> 0;
    return () => {
        state |= 0;
        state = (state + 0x6d2b79f5) | 0;
        let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
        mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
        return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
    };
}

export function makeDsl(resources: number, seed: number): string {
    const random = mulberry32(seed);
    const lines = ["direction right", ""];
    const perGroup = 10;
    const groups = Math.max(1, Math.ceil(resources / perGroup));
    const ids: string[] = [];
    let made = 0;
    for (let group = 0; group < groups && made < resources; group += 1) {
        lines.push(`core:group g${group} "Group ${group}" {`);
        const count = Math.min(perGroup, resources - made);
        for (let i = 0; i < count; i += 1) {
            const id = `n${made}`;
            ids.push(id);
            lines.push(`    aws:lambda ${id} "Node ${made}"`);
            made += 1;
        }
        lines.push("}", "");
    }
    for (let i = 1; i < ids.length; i += 1) lines.push(`${ids[i - 1]} --> ${ids[i]}`);
    for (let i = 0; i < Math.floor(ids.length / 4); i += 1) {
        const from = ids[Math.floor(random() * ids.length)]!;
        const to = ids[Math.floor(random() * ids.length)]!;
        if (from !== to) lines.push(`${from} -.-> ${to} : cross`);
    }
    return `${lines.join("\n")}\n`;
}

