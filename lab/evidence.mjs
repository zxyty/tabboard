// Evidence chains: for a promise a scenario broke, the steps from what the scenario did to the device to the
// consequence, taken from what the bench recorded (events, serial lines, publishes, part changes, app logs).
// Runs in Node and in the page; no imports. A step: { lane, t, text, data?, file?, line?, broken?, ok?, end? }
// lane = a node name, or "plant" for the physical world. Times are bench seconds (the page shows clock time).
//
// What it can tell from data alone: the trigger, the next message the affected device sent, whether the
// receiving side reacted (a command, a relay change), whether its program crashed (and where: the traceback's
// file and line, mapped back to the project file), and the consequence. Where the receiver simply did nothing,
// the step says so and is marked as the broken link; the AI assistant can add the code line for it.

const fmt = (v) => (v == null ? '未知' : Number.isFinite(v) ? (Math.round(v * 10) / 10).toFixed(1) : String(v));
const seqOf = (e) => (e.kind === 'publish' ? e.seq : e.kind === 'serial' ? +(/"seq": ?(\d+)/.exec(e.text)?.[1] ?? NaN) : NaN);

export function evidenceChains({ project, test, result, events, logs = {} }) {
  const partOf = (id) => (project.parts ?? []).find((p) => p.id === id);
  const plantOf = (id) => (project.plant ?? []).find((p) => p.id === id);
  const peerOf = (n) => project.nodes[n]?.uart ?? Object.keys(project.nodes).find((k) => project.nodes[k].uart === n) ?? null;
  const ready = result.readyAt ?? 0;
  const chains = [];
  for (const c of result.checks) {
    if (c.pass) continue;
    const steps = [];
    // when it went wrong
    let tf = events.at(-1)?.t ?? 0;
    if (c.plant) { const low = events.find((e) => e.kind === 'plant' && e.id === c.plant && e.value < c.min && e.t - ready >= (c.between?.[0] ?? 0)); if (low) tf = low.t; }
    else if (c.part) tf = ready + (c.between?.[1] ?? 0);
    else if (c.file && result.missing?.length) { const first = events.find((e) => seqOf(e) === result.missing[0] && !e.injected); if (first) tf = first.t; }

    // the trigger: what the scenario did last before that, preferring faults over gradual changes
    const cands = events.filter((e) => e.t <= tf + 0.5 && ((e.kind === 'fault' && e.state === 'begin') || (e.kind === 'part' && e.set) || (e.kind === 'serial' && e.injected)));
    const rank = (e) => (e.kind === 'fault' || e.fault || e.injected ? 2 : e.ramp ? 1 : 0);
    const trig = cands.sort((a, b) => rank(b) - rank(a) || b.t - a.t)[0];
    let source = null;
    if (trig) {
      if (trig.kind === 'part') {
        const p = partOf(trig.id); source = p?.node ?? null;
        steps.push({ lane: trig.fault ? 'plant' : 'plant', t: trig.t, kind: 'trigger',
          text: trig.fault ? `${p?.label ?? trig.id} 坏了（情景注入）` : trig.ramp ? `${p?.label ?? trig.id} 从 ${fmt(trig.value)} 变到 ${fmt(trig.ramp.to)}（${trig.ramp.over} 秒，情景）` : `${p?.label ?? trig.id} 被设成 ${fmt(trig.value)}（情景）` });
      } else if (trig.kind === 'serial') {
        source = trig.node;
        steps.push({ lane: trig.node, t: trig.t, kind: 'trigger', text: '串口上混进一段乱码（情景注入）', data: trig.text });
      } else {
        source = trig.node;
        steps.push({ lane: trig.node, t: trig.t, kind: 'trigger', text: `${trig.label || ({ unplug: '拔网线', restart: '重启程序', loss: '丢包', delay: '网络延迟' })[trig.fault] || trig.fault}（情景注入）` });
      }
    }
    const t0 = trig?.t ?? ready;

    // the affected device's next message after the trigger
    if (source && trig?.kind !== 'serial') {
      const msg = events.find((e) => e.t >= t0 && (e.kind === 'serial' || e.kind === 'publish') && e.node === source && !e.injected);
      if (msg) steps.push({ lane: source, t: msg.t, kind: 'msg', text: `${source} 发出下一条数据`, data: msg.text ?? `${msg.topic} #${msg.seq}` });
    }

    // the receiving side: crashed? reacted?
    const receiver = source ? (peerOf(source) ?? null) : null;
    const rlog = receiver ? logs[receiver] ?? '' : '';
    const tb = /Traceback[\s\S]*?File "([^"]+)", line (\d+)[\s\S]*?\n(\w+(?:Error|Exception)[^\n]*)/.exec(rlog) ?? /File "([^"]+)", line (\d+)[^\n]*\n[^\n]*\n[\s\S]*?(\w+(?:Error|Exception)[^\n]*)/.exec(rlog);
    if (receiver && tb) {
      // the traceback's last frame is where it died; map the deployed path back to the project file
      const frames = [...rlog.matchAll(/File "([^"]+)", line (\d+)/g)];
      const [, path, line] = frames.at(-1);
      const file = Object.entries(project.nodes[receiver].files ?? {}).find(([dest]) => dest === path)?.[1];
      const after = events.filter((e) => e.t >= t0 && e.kind === 'serial' && e.node === source).length;
      steps.push({ lane: receiver, t: trig?.t ?? t0, kind: 'crash', broken: true, text: `${receiver} 的程序在这里出错退出`, file, line: +line, data: tb[3].trim() });
      if (after) steps.push({ lane: source, t: t0 + 1, kind: 'msg', text: `${source} 之后照常发了 ${after} 条，但没人在读` });
    } else if (receiver) {
      const cmds = events.filter((e) => e.t >= t0 && e.t <= tf + 0.5 && e.kind === 'serial' && e.node === receiver);
      const outs = events.filter((e) => e.t >= t0 && e.t <= tf + 0.5 && e.kind === 'part' && !e.set && partOf(e.id)?.node === source && ['relay', 'led'].includes(partOf(e.id)?.type));
      if (!cmds.length && !outs.length) {
        steps.push({ lane: receiver, t: (steps.at(-1)?.t ?? t0) + 0.2, kind: 'silent', broken: true, text: `${receiver} 收到了，但没有发出任何命令` , data: `${fmt(tf - t0)} 秒里 0 条命令` });
      } else for (const e of cmds.slice(0, 2)) steps.push({ lane: receiver, t: e.t, kind: 'msg', text: `${receiver} 下发命令`, data: e.text, ok: true });
    }

    // the outputs that should have moved
    if (c.part) {
      const p = partOf(c.part), moved = events.filter((e) => e.kind === 'part' && e.id === c.part && !e.set && e.t >= t0);
      const want = c.value ? '开' : '关';
      if (!moved.some((e) => e.value === c.value)) steps.push({ lane: p?.node ?? 'plant', t: tf, kind: 'output', text: `${p?.label ?? c.part} 在 ${c.between?.[0]}–${c.between?.[1]} 秒内一直没有${want}` });
    }

    // the consequence
    if (c.plant) {
      const pl = plantOf(c.plant), low = c.lowest;
      steps.push({ lane: 'plant', t: tf, kind: 'end', end: true, text: `${pl?.label ?? c.plant}降到 ${c.min}°C 以下`, data: low ? `${c.between ? `第 ${c.between[0]}–${c.between[1]} 秒内` : ''}最低 ${fmt(low.value)}°C` : '' });
    } else if (c.file) {
      const m = result.missing ?? [];
      steps.push({ lane: c.node, t: tf, kind: 'end', end: true, text: `${c.node} 的记录少了 ${m.length} 条`, data: m.length ? `缺 #${m[0]}${m.length > 1 ? `–#${m.at(-1)}` : ''}` : '' });
    } else if (c.alive) {
      steps.push({ lane: c.node, t: events.at(-1)?.t ?? tf, kind: 'end', end: true, text: `测试结束时 ${c.node} 的程序已经不在运行` });
    }
    steps.sort((a, b) => a.t - b.t);
    chains.push({ promise: c.promise, check: c, steps });
  }
  return chains;
}
