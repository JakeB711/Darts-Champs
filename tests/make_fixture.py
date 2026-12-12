"""Build a fake tournament article in the wikitext styles Wikipedia uses, to test the parser offline.
R1 and part of R2 are played; the rest is to come."""
import random, sys
random.seed(7)
FIRST = ["Luke","Michael","Gerwyn","Rob","Peter","Nathan","Danny","Stephen","Josh","Dave","Ross","Gary","Jonny","Damon","Dirk","Martin"]
LAST = ["Alder","Brook","Carver","Dunmore","Eckhart","Fallon","Garside","Holt","Ingram","Jessop","Kearns","Lomax","Mercer","Norbury","Oakes","Pryce"]
CC = ["ENG","NED","WAL","SCO","BEL","GER","AUS","NIR","IRL","POL","AUT","JPN"]
players = []
for i in range(128):
    players.append((f"{FIRST[i%16]} {LAST[(i//16)%16]}{'' if i<16*16 else i}", CC[i%len(CC)]))
def cell(p, avg=None, bold=False):
    n, c = p
    b = "'''" if bold else ""
    a = f" <small>''({avg:.2f})''</small>" if avg else ""
    return f"{{{{flagicon|{c}}}}} {b}[[{n} (darts player)|{n}]]{b}{a}"
out = ["Intro text.\n\n== Draw ==\n"]
r1_res, r2_res = {}, {}
for s in range(8):
    lines = ["{{16TeamBracket-Compact-NoSeeds-Byes", "| RD1=First round<br>(best of 5 sets)", "| RD2=Second round", "| RD3=Third round", "| RD4=Fourth round"]
    for k in range(16):
        gi = s*16+k
        mi = gi//2
        a = round(random.uniform(82,104),2)
        if k%2==0: top = random.random()<0.6
        win = top if k%2==0 else not top
        r1_res.setdefault(mi, {})[k%2] = (a, win)
    for k in range(16):
        gi=s*16+k; mi=gi//2
        a, win = r1_res[mi][k%2]
        lines.append(f"| RD1-team{k+1:02d}={cell(players[gi], a, win)}")
        lines.append(f"| RD1-score{k+1:02d}={'3' if win else random.choice(['0','1','2'])}")
    # R2: first 4 of 8 R2 matches in section 0..3 played
    for k in range(8):
        mi = s*8+k  # R1 match index (global) feeding this slot
        w = mi*2 + (0 if r1_res[mi][0][1] else 1)
        played = s < 2
        lines.append(f"| RD2-team{k+1:02d}={cell(players[w], 95.0 if played else None, played and k%2==0)}")
        lines.append(f"| RD2-score{k+1:02d}={('3' if k%2==0 else '1') if played else ''}")
    lines.append("}}\n")
    out.append("\n".join(lines))
out.append("""=== Finals ===
{{8TeamBracket-Compact-NoSeeds
| RD1=Quarter-finals<br>(best of 9 sets)
| RD2=Semi-finals
| RD3=Final
}}
""")
out.append("== Schedule ==\n")
# results tables per day for R1
idx = 0
for day in range(11, 20):
    out.append(f"=== {['Friday','Saturday','Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'][day-11]} {day} December ===\n'''Evening session (19:00 GMT)'''\n")
    out.append('{| class="wikitable"\n! Match no. !! Round !! Player 1 !! Score !! Player 2 !! Set 1 !! Set 2 !! Set 3\n')
    for _ in range(7 if day<19 else 8):
        if idx >= 64: break
        a1, w1 = r1_res[idx][0]; a2, w2 = r1_res[idx][1]
        s1, s2 = (3, 1) if w1 else (1, 3)
        out.append(f"|-\n| {idx+1:02d} || 1 || {cell(players[idx*2], a1, w1)} || {s1}–{s2} || {cell(players[idx*2+1], a2, w2)} || 3–2 || 1–3 || 3–0\n")
        idx += 1
    out.append("|}\n")
out.append("=== Saturday 20 December ===\n'''Afternoon session (12:30 GMT)'''\n{| class=\"wikitable\"\n! Match no. !! Round !! Player 1 !! Score !! Player 2\n|-\n| 65 || 2 || " + cell(players[0]) + " || v || " + cell(players[3]) + "\n|}\n")
out.append("== Statistics ==\n{| class=\"wikitable\"\n! Player !! Round !! Average !! Opponent !! Result\n|-\n| [[A B]] || 1 || 104.1 || [[C D]] || 3–0\n|}\n")
sys.stdout.write("".join(out))
