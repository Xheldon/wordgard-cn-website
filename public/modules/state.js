import { Leaf, ValidationError, Slice, Pos, ChangeSet, Plot, SchemaError, parse, Schema, Node } from 'wordgard/doc';
import { findClusterBreak } from '@marijn/find-cluster-break';

function dec(str) {
    let result = [];
    for (let i = 0; i < str.length; i++)
        result.push(1 << +str[i]);
    return result;
}
const LowTypes = /*@__PURE__*/dec("88888888888888888888888888888888888666888888787833333333337888888000000000000000000000000008888880000000000000000000000000088888888888888888888888888888888888887866668888088888663380888308888800000000000000000000000800000000000000000000000000000008");
const ArabicTypes = /*@__PURE__*/dec("4444448826627288999999999992222222222222222222222222222222222222222222222229999999999999999999994444444444644222822222222222222222222222222222222222222222222222222222222222222222222222222222222222222222222222222222999999949999999229989999223333333333");
const Brackets = /*@__PURE__*/(() => {
    let result = Object.create(null);
    for (let p of ["()", "[]", "{}"]) {
        let l = p.charCodeAt(0), r = p.charCodeAt(1);
        result[l] = r;
        result[r] = -l;
    }
    return result;
})();
const BracketStack = [];
function charType$1(ch) {
    return ch <= 0xf7 ? LowTypes[ch] :
        0x590 <= ch && ch <= 0x5f4 ? 2 :
            0x600 <= ch && ch <= 0x6f9 ? ArabicTypes[ch - 0x600] :
                0x6ee <= ch && ch <= 0x8ac ? 4 :
                    0x2000 <= ch && ch <= 0x200c ? 256 :
                        0xfb50 <= ch && ch <= 0xfdff ? 4 :
                            ch == 0xfffc ? 256 : 1;
}
const BidiRE = /[\u0590-\u05f4\u0600-\u06ff\u0700-\u08ac\ufb50-\ufdff]/;
class BidiSpan {
    from;
    to;
    level;
    get ltr() { return (this.level % 2) == 0; }
    constructor(
    from, 
    to, 
    level) {
        this.from = from;
        this.to = to;
        this.level = level;
    }
    side(end, ltr) { return (this.ltr == ltr) == end ? this.to : this.from; }
    forward(forward, ltr) { return forward == (this.ltr == ltr); }
    static find(order, index, assoc) {
        let maybe = -1;
        for (let i = 0; i < order.length; i++) {
            let span = order[i];
            if (span.from <= index && span.to >= index &&
                (maybe < 0 || (assoc != 0 ? (assoc < 0 ? span.from < index : span.to > index) : order[maybe].level > span.level)))
                maybe = i;
        }
        if (maybe < 0)
            throw new RangeError("Index out of range");
        return maybe;
    }
    static strongDir(ch) {
        let type = charType$1(ch);
        if (type == 1)
            return true;
        if (type == 2 || type == 4)
            return false;
        return null;
    }
}
const types = [];
function computeCharTypes(line, rFrom, rTo, isolates, outerType) {
    for (let iI = 0; iI <= isolates.length; iI++) {
        let from = iI ? isolates[iI - 1].to : rFrom, to = iI < isolates.length ? isolates[iI].from : rTo;
        let prevType = iI ? 256 : outerType;
        for (let i = from, prev = prevType, prevStrong = prevType; i < to; i++) {
            let type = charType$1(line.charCodeAt(i));
            if (type == 512)
                type = prev;
            else if (type == 8 && prevStrong == 4)
                type = 16;
            types[i] = type == 4 ? 2 : type;
            if (type & 7)
                prevStrong = type;
            prev = type;
        }
        for (let i = from, prev = prevType, prevStrong = prevType; i < to; i++) {
            let type = types[i];
            if (type == 128) {
                if (i < to - 1 && prev == types[i + 1] && (prev & 24))
                    type = types[i] = prev;
                else
                    types[i] = 256;
            }
            else if (type == 64) {
                let end = i + 1;
                while (end < to && types[end] == 64)
                    end++;
                let replace = (i && prev == 8) || (end < rTo && types[end] == 8) ? (prevStrong == 1 ? 1 : 8) : 256;
                for (let j = i; j < end; j++)
                    types[j] = replace;
                i = end - 1;
            }
            else if (type == 8 && prevStrong == 1) {
                types[i] = 1;
            }
            prev = type;
            if (type & 7)
                prevStrong = type;
        }
    }
}
function processBracketPairs(line, rFrom, rTo, isolates, outerType) {
    let oppositeType = outerType == 1 ? 2 : 1;
    for (let iI = 0, sI = 0, context = 0; iI <= isolates.length; iI++) {
        let from = iI ? isolates[iI - 1].to : rFrom, to = iI < isolates.length ? isolates[iI].from : rTo;
        for (let i = from, ch, br, type; i < to; i++) {
            if (br = Brackets[ch = line.charCodeAt(i)]) {
                if (br < 0) {                    for (let sJ = sI - 3; sJ >= 0; sJ -= 3) {
                        if (BracketStack[sJ + 1] == -br) {
                            let flags = BracketStack[sJ + 2];
                            let type = (flags & 2) ? outerType :
                                !(flags & 4) ? 0 :
                                    (flags & 1) ? oppositeType : outerType;
                            if (type)
                                types[i] = types[BracketStack[sJ]] = type;
                            sI = sJ;
                            break;
                        }
                    }
                }
                else if (BracketStack.length == 189) {
                    break;
                }
                else {
                    BracketStack[sI++] = i;
                    BracketStack[sI++] = ch;
                    BracketStack[sI++] = context;
                }
            }
            else if ((type = types[i]) == 2 || type == 1) {
                let embed = type == outerType;
                context = embed ? 0 : 1;
                for (let sJ = sI - 3; sJ >= 0; sJ -= 3) {
                    let cur = BracketStack[sJ + 2];
                    if (cur & 2)
                        break;
                    if (embed) {
                        BracketStack[sJ + 2] |= 2;
                    }
                    else {
                        if (cur & 4)
                            break;
                        BracketStack[sJ + 2] |= 4;
                    }
                }
            }
        }
    }
}
function processNeutrals(rFrom, rTo, isolates, outerType) {
    for (let iI = 0, prev = outerType; iI <= isolates.length; iI++) {
        let from = iI ? isolates[iI - 1].to : rFrom, to = iI < isolates.length ? isolates[iI].from : rTo;
        for (let i = from; i < to;) {
            let type = types[i];
            if (type == 256) {
                let end = i + 1;
                for (;;) {
                    if (end == to) {
                        if (iI == isolates.length)
                            break;
                        end = isolates[iI++].to;
                        to = iI < isolates.length ? isolates[iI].from : rTo;
                    }
                    else if (types[end] == 256) {
                        end++;
                    }
                    else {
                        break;
                    }
                }
                let beforeL = prev == 1;
                let afterL = (end < rTo ? types[end] : outerType) == 1;
                let replace = beforeL == afterL ? (beforeL ? 1 : 2) : outerType;
                for (let j = end, jI = iI, fromJ = jI ? isolates[jI - 1].to : rFrom; j > i;) {
                    if (j == fromJ) {
                        j = isolates[--jI].from;
                        fromJ = jI ? isolates[jI - 1].to : rFrom;
                    }
                    types[--j] = replace;
                }
                i = end;
            }
            else {
                prev = type;
                i++;
            }
        }
    }
}
function emitSpans(line, from, to, level, baseLevel, isolates, order) {
    let ourType = level % 2 ? 2 : 1;
    if ((level % 2) == (baseLevel % 2)) {        for (let iCh = from, iI = 0; iCh < to;) {
            let sameDir = true, isNum = false;
            if (iI == isolates.length || iCh < isolates[iI].from) {
                let next = types[iCh];
                if (next != ourType) {
                    sameDir = false;
                    isNum = next == 16;
                }
            }
            let recurse = !sameDir && ourType == 1 ? [] : null;
            let localLevel = sameDir ? level : level + 1;
            let iScan = iCh;
            run: for (;;) {
                if (iI < isolates.length && iScan == isolates[iI].from) {
                    if (isNum)
                        break run;
                    let iso = isolates[iI];
                    if (!sameDir)
                        for (let upto = iso.to, jI = iI + 1;;) {
                            if (upto == to)
                                break run;
                            if (jI < isolates.length && isolates[jI].from == upto)
                                upto = isolates[jI++].to;
                            else if (types[upto] == ourType)
                                break run;
                            else
                                break;
                        }
                    iI++;
                    if (recurse) {
                        recurse.push(iso);
                    }
                    else {
                        if (iso.from > iCh)
                            order.push(new BidiSpan(iCh, iso.from, localLevel));
                        let dirSwap = iso.ltr != !(localLevel % 2);
                        computeSectionOrder(line, dirSwap ? level + 1 : level, baseLevel, iso.inner, iso.from, iso.to, order);
                        iCh = iso.to;
                    }
                    iScan = iso.to;
                }
                else if (iScan == to || (sameDir ? types[iScan] != ourType : types[iScan] == ourType)) {
                    break;
                }
                else {
                    iScan++;
                }
            }
            if (recurse)
                emitSpans(line, iCh, iScan, level + 1, baseLevel, recurse, order);
            else if (iCh < iScan)
                order.push(new BidiSpan(iCh, iScan, localLevel));
            iCh = iScan;
        }
    }
    else {
        for (let iCh = to, iI = isolates.length; iCh > from;) {
            let sameDir = true, isNum = false;
            if (!iI || iCh > isolates[iI - 1].to) {
                let next = types[iCh - 1];
                if (next != ourType) {
                    sameDir = false;
                    isNum = next == 16;
                }
            }
            let recurse = !sameDir && ourType == 1 ? [] : null;
            let localLevel = sameDir ? level : level + 1;
            let iScan = iCh;
            run: for (;;) {
                if (iI && iScan == isolates[iI - 1].to) {
                    if (isNum)
                        break run;
                    let iso = isolates[--iI];
                    if (!sameDir)
                        for (let upto = iso.from, jI = iI;;) {
                            if (upto == from)
                                break run;
                            if (jI && isolates[jI - 1].to == upto)
                                upto = isolates[--jI].from;
                            else if (types[upto - 1] == ourType)
                                break run;
                            else
                                break;
                        }
                    if (recurse) {
                        recurse.push(iso);
                    }
                    else {
                        if (iso.to < iCh)
                            order.push(new BidiSpan(iso.to, iCh, localLevel));
                        let dirSwap = iso.ltr != !(localLevel % 2);
                        computeSectionOrder(line, dirSwap ? level + 1 : level, baseLevel, iso.inner, iso.from, iso.to, order);
                        iCh = iso.from;
                    }
                    iScan = iso.from;
                }
                else if (iScan == from || (sameDir ? types[iScan - 1] != ourType : types[iScan - 1] == ourType)) {
                    break;
                }
                else {
                    iScan--;
                }
            }
            if (recurse)
                emitSpans(line, iScan, iCh, level + 1, baseLevel, recurse, order);
            else if (iScan < iCh)
                order.push(new BidiSpan(iScan, iCh, localLevel));
            iCh = iScan;
        }
    }
}
function computeSectionOrder(line, level, baseLevel, isolates, from, to, order) {
    let outerType = (level % 2 ? 2 : 1);
    computeCharTypes(line, from, to, isolates, outerType);
    processBracketPairs(line, from, to, isolates, outerType);
    processNeutrals(from, to, isolates, outerType);
    emitSpans(line, from, to, level, baseLevel, isolates, order);
}
function computeOrder(line, ltr, isolates) {
    if (!line)
        return [new BidiSpan(0, 0, ltr ? 0 : 1)];
    if (ltr && !isolates.length && !BidiRE.test(line))
        return trivialOrder(line.length);
    if (isolates.length)
        while (line.length > types.length)
            types[types.length] = 256;    let order = [], level = ltr ? 0 : 1;
    computeSectionOrder(line, level, level, isolates, 0, line.length, order);
    return order;
}
function trivialOrder(length) {
    return [new BidiSpan(0, length, 0)];
}

const cache = /*@__PURE__*/(() => new WeakMap)();
class TextblockMap {
    start;
    node;
    ltr;
    text;
    _order;
    config;
    sections;
    constructor(
    start, 
    node, 
    ltr, 
    text, _order, config, 
    sections) {
        this.start = start;
        this.node = node;
        this.ltr = ltr;
        this.text = text;
        this._order = _order;
        this.config = config;
        this.sections = sections;
    }
    get end() { return this.start + this.node.contentLength; }
    get order() {
        return this._order || (this._order = computeOrder(this.text, this.ltr, []));
    }
    static get(cx, start, node) {
        let cached = cache.get(node);
        if (cached && cached.config == cx.config)
            return cached.start == start ? cached
                : new TextblockMap(start, node, cached.ltr, cached.text, cached._order, cx.config, cached.sections);
        let result = TextblockMap.create(start, node, cx.config);
        cache.set(node, result);
        return result;
    }
    static create(start, node, config) {
        let text = "", sections = [], sectionPos = 0;
        let flush = (upto) => {
            if (upto > sectionPos)
                sections.push((upto - sectionPos) << 2);
        };
        let scan = (node, pos) => {
            for (let ch of node.content) {
                if (ch.is(Leaf.Text)) {
                    text += ch.param;
                }
                else if (ch.isLeaf || config.isAtom(ch.type)) {
                    text += "\ufffc";
                    if (ch.length > 1) {
                        flush(pos);
                        sections.push((ch.length << 2) | 1);
                        sectionPos = pos + ch.length;
                    }
                }
                else {
                    text += " ";
                    scan(ch, pos + 1);
                    text += " ";
                }
                pos += ch.length;
            }
        };
        scan(node, 0);
        flush(node.contentLength);
        return new TextblockMap(start, node, config.textblockLTR(node), text, null, config, sections);
    }
    toIndex(pos) {
        if (pos < this.start)
            return 0;
        let off = pos - this.start, idx = 0;
        for (let n of this.sections) {
            let len = n >> 2, flag = n & 3;
            if (flag == 0) {
                if (off <= len)
                    return idx + off;
                off -= len;
                idx += len;
            }
            else if (flag == 1) {
                if (off < len)
                    return idx;
                off -= len;
                idx++;
            }
            else {
                if (off > 0)
                    off--;
            }
        }
        return idx;
    }
    fromIndex(index) {
        let off = this.start;
        for (let n of this.sections) {
            let len = n >> 2, flag = n & 3;
            if (flag == 0) {
                if (len > index)
                    return off + index;
                index -= len;
            }
            else if (flag == 1) {
                if (!index)
                    return off;
                index--;
            }
            else {
                if (!index)
                    return off + (flag == 2 ? 1 : 0);
            }
            off += len;
        }
        return off;
    }
    moveVisually(start, side, forward) {
        if (!this.text.length)
            return null;
        let startIndex = this.toIndex(start), { order, ltr } = this, spanI;
        if (startIndex == 0 && side < 0) {            if (!forward)
                return null;
            startIndex = order[spanI = 0].side(false, this.ltr);
        }
        else if (startIndex == this.text.length && side > 0) {            if (forward)
                return null;
            startIndex = order[spanI = order.length - 1].side(true, this.ltr);
        }
        else {
            spanI = BidiSpan.find(order, startIndex, side);
        }
        let span = order[spanI], spanEnd = span.side(forward, ltr);
        if (startIndex == spanEnd) {
            let nextI = spanI += forward ? 1 : -1;
            if (nextI < 0 || nextI >= order.length)
                return null;
            span = order[spanI = nextI];
            startIndex = span.side(!forward, ltr);
            spanEnd = span.side(forward, ltr);
        }
        let nextIndex = findClusterBreak(this.text, startIndex, span.forward(forward, ltr));
        if (nextIndex == startIndex)
            return null;
        if (nextIndex < span.from || nextIndex > span.to)
            nextIndex = spanEnd;
        if (nextIndex == spanEnd) {
            let nextSpan = spanI == (forward ? order.length - 1 : 0) ? null : order[spanI + (forward ? 1 : -1)];
            if (!nextSpan)
                return forward ? { pos: this.start + this.node.contentLength, side: 1 }
                    : { pos: this.start, side: -1 };
            if (nextSpan.level + (forward ? 0 : 1) < span.level)
                return { pos: this.fromIndex(nextSpan.side(!forward, this.ltr)),
                    side: nextSpan.forward(forward, this.ltr) ? 1 : -1 };
        }
        return { pos: this.fromIndex(nextIndex), side: nextIndex != spanEnd ? 1 : span.forward(forward, ltr) ? -1 : 1 };
    }
    moveLogically(start, forward) {
        let index = this.toIndex(start);
        let next = findClusterBreak(this.text, index, forward);
        return next == index ? null : { pos: this.fromIndex(next), side: 1 };
    }
}

class SelectionType {
    tag;
    cls;
    toJSON;
    fromJSON;
    constructor(tag, cls, toJSON, fromJSON) {
        this.tag = tag;
        this.cls = cls;
        this.toJSON = toJSON;
        this.fromJSON = fromJSON;
    }
}
class GardSelection {
    anchor;
    head;
    goalColumn;
    constructor(
    anchor, 
    head, 
    goalColumn) {
        this.anchor = anchor;
        this.head = head;
        this.goalColumn = goalColumn;
    }
    get from() { return Math.min(this.anchor, this.head); }
    get to() { return Math.max(this.anchor, this.head); }
    get empty() { return this.anchor == this.head; }
    get isCursor() { return this.empty && this instanceof GardSelection.Text; }
    get ranges() { return [this]; }
    toSlice(doc) {
        let slice;
        for (let range of this.ranges) {
            let cur = Slice.get(doc, range.from, range.to);
            slice = slice ? slice.concat(cur) : cur;
        }
        return slice;
    }
    get headSide() { return this.head > this.anchor ? -1 : 1; }
    get anchorSide() { return this.anchor > this.head ? -1 : 1; }
    eqPos(other) {
        return this.anchor == other.anchor && this.head == other.head;
    }
    check(config, doc) {
        if (!config.staticFacet(GardSelection.selectionType).some(t => this instanceof t.cls))
            throw new RangeError("Unsupported selection type");
        if (this.from < 0 || this.to > doc.length)
            throw new RangeError(`Selection out of document range`);
    }
    resolve(doc) { return GardSelection.Resolved.create(doc, this); }
    toJSON(state) {
        let type = state.facet(GardSelection.selectionType).find(tp => this instanceof tp.cls);
        if (!type)
            throw new Error("Selection type not enabled in state given to GardSelection.toJSON");
        let result = type.toJSON(this);
        result.type = type.tag;
        return result;
    }
    static fromJSON(cx, json) {
        let { doc, config } = cx, tag = json.type;
        let types = config.staticFacet(GardSelection.selectionType);
        let type = types.find(tp => tp.tag == tag);
        if (!type)
            throw new Error(`Unknown selection type '${tag}' in GardSelection.fromJSON`);
        return type.fromJSON(doc, json);
    }
    static cursor(pos, side, goalColumn) {
        return GardSelection.Text.createInner(pos, pos, side, true, goalColumn);
    }
    static near(cx, pos, side = 1, bias = 1) {
        let norm = findNormalAt(cx, pos, bias, side);
        return GardSelection.cursor(norm.pos, norm.side);
    }
    static range(anchor, head, headSide, goalColumn) {
        return GardSelection.Text.createInner(anchor, head ?? anchor, headSide, true, goalColumn);
    }
    static undirectionalRange(from, to) {
        return GardSelection.Text.createInner(from, to, 1, false);
    }
    static node(pos, node, goalColumn) {
        return GardSelection.Node.create(pos, node, goalColumn);
    }
    nextNormalCursor(cx, forward = true) {
        let found = scanNormalFrom(cx, this.head, this.headSide, forward);
        return found && GardSelection.cursor(found.pos, found.side);
    }
    skipWord(cx, forward = true) {
        let found = skipWord(cx, this.head, this.headSide, forward);
        return found && GardSelection.cursor(found.pos, found.side);
    }
    replaceWith(content) {
        if (!(content instanceof Slice) && !Array.isArray(content))
            content = [content];
        let changes = [];
        for (let { from, to } of this.ranges) {
            if (from == this.from && to == this.to)
                changes.push({ from, to, fit: content });
            else if (from != to)
                changes.push({ from, to });
        }
        return { merge: changes };
    }
    static atStart(cx, block) {
        return cursorAtStart(cx, block);
    }
    static atEnd(cx, block) {
        let found = block ? { pos: block.end, side: 1 }
            : cx.doc.inlineContent ? { pos: cx.doc.length, side: 1 }
                : findNormalAt(cx, cx.doc.length, -1, -1);
        return GardSelection.cursor(found.pos, found.side);
    }
}
;GardSelection = /*@__PURE__*/(function (GardSelection) {
    function define(tag, cls, toJSON, fromJSON) {
        return GardSelection.selectionType.of(new SelectionType(tag, cls, toJSON, fromJSON));
    }
    GardSelection.define = define;
    class Text extends GardSelection {
        _headSide;
        directional;
        marks;
        constructor(anchor, head, _headSide, 
        directional, goalColumn, 
        marks) {
            super(anchor, head, goalColumn);
            this._headSide = _headSide;
            this.directional = directional;
            this.marks = marks;
        }
        static createInner(anchor, head, side, directional, goalColumn, marks) {
            return new Text(anchor, head, side ?? (head > anchor ? -1 : 1), directional, goalColumn, marks);
        }
        get headSide() {
            return this._headSide;
        }
        get anchorSide() {
            return this.anchor == this.head ? this._headSide : super.anchorSide;
        }
        static create(spec) {
            let { anchor, head = anchor } = spec;
            return Text.createInner(anchor, head, spec.headSide, spec.directional !== false, spec.goalColumn, spec.marks);
        }
        map(change, cx, assoc = -1) {
            let from, to;
            if (this.empty) {
                from = to = change.mapPos(this.from, assoc);
            }
            else {
                from = change.mapPos(this.from, 1);
                to = Math.max(from, change.mapPos(this.to, -1));
            }
            return Text.createInner(from, to, this.headSide, this.directional, this.goalColumn, this.marks);
        }
        eq(other) {
            return other instanceof Text && this.eqPos(other) && this.headSide == other.headSide &&
                (this.marks == other.marks || !!(this.marks && other.marks && this.marks.length == other.marks.length &&
                    this.marks.every((p, i) => p.eq(other.marks[i]))));
        }
    }
    GardSelection.Text = Text;
    (function (Text) {
        Text.type = new SelectionType("text", Text, ((sel) => {
            let result = { anchor: sel.anchor };
            if (sel.headSide != (sel.head > sel.anchor ? -1 : 1))
                result.side = sel.headSide;
            if (!sel.empty)
                result.head = sel.head;
            if (sel.marks) {
                result.marks = {};
                for (let mark of sel.marks)
                    result.marks[mark.name] = mark.value;
            }
            return result;
        }), ((doc, json) => {
            if (!json || typeof json.anchor != "number")
                throw new ValidationError("Invalid JSON representation for GardSelection.Text");
            let anchor = json.anchor, head = typeof json.head == "number" ? json.head : anchor;
            let marks = json.marks ? doc.schema.marksFromJSON(json.marks) : undefined;
            return Text.createInner(anchor, head, json.side == 1 || json.side == -1 ? json.side : undefined, json.directional !== false, undefined, marks);
        }));
    })(Text = GardSelection.Text || (GardSelection.Text = {}));
    class Node extends GardSelection {
        node;
        constructor(from, to, 
        node, goalColumn) {
            super(from, to, goalColumn);
            this.node = node;
        }
        static create(pos, node, goalColumn) {
            return new Node(pos, pos + node.length, node, goalColumn);
        }
        map(change, cx, assoc = -1) {
            let newPos = change.mapPos(this.anchor, 1, "after");
            if (newPos == null)
                return GardSelection.near(cx, change.mapPos(this.anchor, assoc), assoc);
            return Node.create(newPos, cx.doc.nodeAt(newPos));
        }
        eq(other) {
            return other instanceof Node && other.anchor == this.anchor;
        }
    }
    GardSelection.Node = Node;
    (function (Node) {
        Node.type = new SelectionType("node", Node, (sel) => ({ pos: sel.anchor }), (doc, json) => {
            let node = json && typeof json.pos == "number" && doc.nodeAt(json.pos);
            if (!node || node.isText || !node.type.isSelectable)
                throw new ValidationError("Invalid GardSelection.Node JSON representation");
            return Node.create(json.pos, node);
        });
    })(Node = GardSelection.Node || (GardSelection.Node = {}));
    class Resolved {
        doc;
        selection;
        anchor;
        head;
        _ranges = null;
        constructor(
        doc, 
        selection) {
            this.doc = doc;
            this.selection = selection;
            this.anchor = doc.resolve(selection.anchor);
            this.head = selection.empty ? this.anchor : doc.resolve(selection.head);
        }
        static create(doc, selection) { return new Resolved(doc, selection); }
        get from() { return this.anchor.pos < this.head.pos ? this.anchor : this.head; }
        get to() { return this.anchor.pos > this.head.pos ? this.anchor : this.head; }
        get ranges() {
            return this._ranges || (this._ranges = this.resolveRanges());
        }
        resolveRanges() {
            return this.selection.ranges.map(({ from, to }) => ({ from: this.doc.resolve(from), to: this.doc.resolve(to) }));
        }
        get activeMarks() {
            return (this.selection instanceof GardSelection.Text && this.selection.marks) || this.from.marks(this.to);
        }
    }
    GardSelection.Resolved = Resolved;
;return GardSelection})(GardSelection);
function cursorAtStart(cx, block) {
    let found = block
        ? { pos: block.start, side: -1 }
        : cx.doc.inlineContent ? { pos: 0, side: -1 }
            : findNormalAt(cx, 0, 1, 1);
    return GardSelection.cursor(found.pos, found.side);
}
function isBarrier(cx, node) {
    if (node.isLeaf)
        return node.isBlock;
    let override = node.type.spec.cursorBarrier;
    if (override != null)
        return override;
    return node.isBlock && (node.type.isolating || node.type.preserveWhitespace || cx.config.isAtom(node.type));
}
function scanNormalFrom(cx, from, side, forward) {
    let pos = cx.doc.resolve(from), pastBarrier = false;
    if (pos.parent.node.inlineContent) {
        let block = pos.textblockParent;
        let map = TextblockMap.get(cx, block.start, block.node);
        let next = cx.config.visualCursorMotion ? map.moveVisually(pos.pos, side, forward) : map.moveLogically(pos.pos, forward);
        if (next != null)
            return next;
        if (!block.parent)
            return null;
        pos = Pos.create(block.parent, forward ? block.after : block.before, block.index + (forward ? 1 : 0), 0);
        pastBarrier = isBarrier(cx, block.node);
    }
    else {
        pastBarrier = !pos.parent.parent && pos.index == (forward ? 0 : pos.parent.content.length);
        for (let { parent: { node }, index } = pos; !pastBarrier && (forward ? index : index < node.content.length);) {
            let next = node.content[forward ? index - 1 : index];
            if (isBarrier(cx, next))
                pastBarrier = true;
            if (next.isLeaf) {
                index += forward ? 1 : -1;
            }
            else {
                if (next.inlineContent)
                    break;
                node = next;
                index = forward ? next.content.length : 0;
            }
        }
    }
    let bottom = pos.pos, step = forward ? 1 : -1;
    for (let { parent, index } = pos, p = pos.pos;;) {
        let { node, parent: next } = parent;
        if (node.inlineContent)
            return { pos: p, side: forward ? -1 : 1 };
        if (index == (forward ? node.content.length : 0)) {
            let barrier = !next || isBarrier(cx, node);
            if ((bottom != from) && pastBarrier && barrier)
                return { pos: bottom, side: forward ? -1 : 1 };
            if (!next)
                return null;
            index = parent.index + (forward ? 1 : 0);
            parent = next;
            p += step;
            bottom = p;
            if (barrier)
                pastBarrier = true;
        }
        else {
            let nextNode = node.content[index - (forward ? 0 : 1)];
            let barrier = isBarrier(cx, nextNode);
            if (pastBarrier && (bottom != from) && barrier)
                return { pos: bottom, side: forward ? -1 : 1 };
            if (nextNode.isLeaf || cx.config.isAtom(nextNode.type)) {
                index += step;
                p += nextNode.length * step;
            }
            else {
                if (!forward)
                    index--;
                parent = Pos.Plot.create(parent, nextNode, forward ? p : p - nextNode.length, index);
                p += step;
                index = forward ? 0 : nextNode.content.length;
            }
            if (barrier) {
                pastBarrier = true;
                bottom = p;
            }
        }
    }
}
function findNormalAt(cx, pos, bias, defaultSide) {
    let res = cx.doc.resolve(pos), lowest = pos;
    if (res.inText) {
        let text = res.parent.content[res.index].tag.param;
        let off = bias > 0 ? findClusterBreak(text, res.inText - 1) : findClusterBreak(text, res.inText + 1, false);
        pos += off - res.inText;
        if (off > 0 && off < text.length)
            return { pos, side: defaultSide };
        res = Pos.create(res.parent, pos, res.index + (off ? 1 : 0), 0);
    }
    for (let pass = 0; pass < 2; pass++) {
        let dir = !pass ? bias : -bias, { parent, index } = res, curPos = pos;
        for (;;) {
            if (parent.node.inlineContent)
                return { pos: curPos, side: defaultSide };
            if (index == (dir > 0 ? parent.content.length : 0)) {
                if (isBarrier(cx, parent.node) || !parent.parent)
                    break;
                lowest = curPos = curPos + dir;
                index = parent.index + (dir > 0 ? 1 : 0);
                parent = parent.parent;
            }
            else {
                let nextIndex = index + (dir > 0 ? 0 : -1), next = parent.content[nextIndex];
                if (next.isLeaf || isBarrier(cx, next))
                    break;
                if (!parent.node.inlineContent && next.inlineContent)
                    return { pos: curPos + dir, side: -dir };
                parent = Pos.Plot.create(parent, next, curPos, nextIndex);
                index = dir > 0 ? 0 : next.content.length;
                curPos += dir;
            }
        }
    }
    return { pos: lowest, side: defaultSide };
}
function skipWord(cx, start, side, forward) {
    let last = null;
    let block = null;
    for (let pos = start, visually = cx.config.visualCursorMotion;;) {
        if (pos < 0 || pos > cx.doc.length)
            return last;
        if (block && (pos < block.start || pos > block.end)) {
            block = null;
            side = forward ? -1 : 1;
        }
        if (!block) {
            let textblock = cx.doc.resolve(pos).textblockParent;
            block = textblock && TextblockMap.get(cx, textblock.start, textblock.node);
        }
        if (!block) {
            let next = scanNormalFrom(cx, pos, side, forward);
            if (!next)
                return last;
            ({ pos, side } = next);
        }
        else if (visually) {
            let index = block.toIndex(pos);
            let spanI = BidiSpan.find(block.order, index, side), span = block.order[spanI];
            if (forward && index == span.side(true, block.ltr)) {
                if (spanI == block.order.length - 1) {
                    pos = block.end + 1;
                    continue;
                }
                span = block.order[++spanI];
                pos = block.fromIndex(span.side(false, block.ltr));
            }
            else if (!forward && index == span.side(false, block.ltr)) {
                if (!spanI) {
                    pos = block.start - 1;
                    continue;
                }
                span = block.order[--spanI];
                pos = block.fromIndex(span.side(true, block.ltr));
            }
            let dir = (span.ltr == block.ltr) == forward ? 1 : -1;
            let group = groupAt(block, pos, dir);
            if (!group) {
                pos = forward ? block.end + 1 : block.start - 1;
            }
            else {
                let end = dir < 0 ? Math.max(block.fromIndex(span.from), group.from) : Math.min(block.fromIndex(span.to), group.to);
                pos = end;
                side = -dir;
                last = { pos, side };
                if (group.type == "word")
                    return last;
            }
        }
        else {
            let group = groupAt(block, pos, forward ? 1 : -1);
            if (!group) {
                pos = forward ? block.end + 1 : block.start - 1;
            }
            else {
                pos = forward ? group.to : group.from;
                side = forward ? -1 : 1;
                last = { pos, side };
                if (group.type == "word")
                    return last;
            }
        }
    }
}
function charType(ch) {
    return ch == "\ufffc" ? null : /\s/.test(ch) ? "space" : /\p{L}|\p{N}/u.test(ch) ? "word" : "other";
}
function groupAt(block, pos, bias) {
    let index = block.toIndex(pos);
    let typeBefore = index == 0 ? null : charType(block.text[index - 1]);
    let typeAfter = index == block.text.length ? null : charType(block.text[index]);
    let type;
    if (typeBefore == typeAfter || bias < 0) {
        type = typeBefore;
    }
    else if (bias > 0) {
        type = typeAfter;
    }
    else {
        type = typeBefore == "word" || typeAfter == "word" ? "word"
            : !typeBefore ? typeAfter : !typeAfter ? typeBefore : "other";
    }
    if (!type)
        return null;
    if (type != "space" && Intl.Segmenter) {
        let before = /[^\s\ufffc]*$/.exec(block.text.slice(0, index));
        let after = /^[^\s\ufffc]*/.exec(block.text.slice(index));
        let base = pos - before[0].length;
        let segments = new Intl.Segmenter(undefined, { granularity: "word" }).segment(before[0] + after[0]);
        for (let seg of segments)
            if (seg.isWordLike) {
                let from = seg.index + base, to = from + seg.segment.length;
                if (to >= pos && from <= pos && (!bias || (bias < 0 ? from < pos : to > pos)))
                    return { from, to, type: "word" };
            }
    }
    let startI = index, endI = index;
    while (startI > 0 && charType(block.text[startI - 1]) == type)
        startI--;
    while (endI < block.text.length && charType(block.text[endI]) == type)
        endI++;
    return startI < endI ? { from: pos - (index - startI), to: pos + (endI - index), type } : null;
}

function debugString(value) {
    let tp = typeof value;
    if (tp == "string")
        return JSON.stringify(value);
    if (tp == "function")
        return /.*?\)/.exec(value.toString())?.[0] || value;
    if (Array.isArray(value))
        return `[${value.map(debugString)}]`;
    return value;
}

class Transaction {
    startState;
    changes;
    selection;
    effects;
    annotations;
    scrollIntoView;
    _state = null;
    constructor(
    startState, 
    changes, 
    selection, 
    effects, 
    annotations, 
    scrollIntoView) {
        this.startState = startState;
        this.changes = changes;
        this.selection = selection;
        this.effects = effects;
        this.annotations = annotations;
        this.scrollIntoView = scrollIntoView;
        if (!annotations.some((a) => a.type == Transaction.time))
            this.annotations = annotations.concat(Transaction.time.of(Date.now()));
        this.newDoc = this.changes.apply(this.startState.doc);
        this.newSelection = selection || startState.selection.map(changes, { doc: this.newDoc, config: this.startState.config });
        this.newSelection.check(startState.config, this.newDoc);
    }
    newSelection;
    newDoc;
    static create(startState, spec) {
        return new Transaction(startState, spec.changes, spec.selection, spec.effects, spec.annotations, spec.scrollIntoView);
    }
    get state() {
        if (!this._state)
            this.startState.applyTransaction(this);
        return this._state;
    }
    annotation(type) {
        for (let ann of this.annotations)
            if (ann.type == type)
                return ann.value;
        return undefined;
    }
    get docChanged() { return !this.changes.empty; }
    get reconfigured() { return this.startState.config != this.state.config; }
    isUserEvent(event) {
        let e = this.annotation(Transaction.userEvent);
        return !!(e && (e == event || e.length > event.length && e.startsWith(event) && e[event.length] == "."));
    }
}
;Transaction = /*@__PURE__*/(function (Transaction) {
    function merge(state, a, b) {
        let rA = resolveTransactionInner(state, null, a);
        return mergeTransaction(state, rA, resolveTransactionInner(state, rA.changes, b));
    }
    Transaction.merge = merge;
    function append(tr) {
        let result = [tr], top = tr.state;
        let appenders = tr.startState.facet(Transaction.appender);
        if (!appenders.length)
            return result;
        for (let seen = appenders.map(() => 0);;) {
            let done = true;
            for (let i = 0; i < appenders.length; i++) {
                let from = seen[i];
                if (from < result.length) {
                    let add = appenders[i](from ? result.slice(from) : result, top);
                    if (add) {
                        let tr = top.update(Transaction.merge(top, add, { annotations: Transaction.appended.of(true) }));
                        result.push(tr);
                        top = tr.state;
                        done = false;
                    }
                    seen[i] = result.length;
                }
            }
            if (done)
                return result;
        }
    }
    Transaction.append = append;
    class Annotation {
        type;
        value;
        constructor(
        type, 
        value) {
            this.type = type;
            this.value = value;
        }
        static define(name) { return Transaction.Annotation.Type.new(name || null); }
        toString() { return `${this.type}(${debugString(this.value)})`; }
    }
    Transaction.Annotation = Annotation;
    (function (Annotation) {
        class Type {
            name;
            constructor(
            name) {
                this.name = name;
            }
            static new(name) { return new Type(name); }
            of(value) { return new Transaction.Annotation(this, value); }
            toString() { return "Annotation" + (this.name ? ":" + this.name : ""); }
        }
        Annotation.Type = Type;
    })(Annotation = Transaction.Annotation || (Transaction.Annotation = {}));
    Transaction.time = Transaction.Annotation.define("time");
    Transaction.userEvent = Annotation.define("userEvent");
    Transaction.addToHistory = Annotation.define("addToHistory");
    Transaction.remote = Annotation.define("remote");
    Transaction.appended = Annotation.define("appended");
    class Effect {
        type;
        value;
        constructor(
        type, 
        value) {
            this.type = type;
            this.value = value;
        }
        map(mapping) {
            let mapped = this.type.map(this.value, mapping);
            return mapped === undefined ? undefined : mapped == this.value ? this : new Transaction.Effect(this.type, mapped);
        }
        is(type) { return this.type == type; }
        static define(spec = {}) {
            return Effect.Type.new(spec.map || (v => v), spec.name || null);
        }
        toString() { return `${this.type}(${debugString(this.value)})`; }
    }
    Transaction.Effect = Effect;
    (function (Effect) {
        function mapEffects(effects, mapping) {
            if (!effects.length)
                return effects;
            let result = [];
            for (let effect of effects) {
                let mapped = effect.map(mapping);
                if (mapped)
                    result.push(mapped);
            }
            return result;
        }
        Effect.mapEffects = mapEffects;
        class Type {
            map;
            name;
            constructor(
            map, 
            name) {
                this.map = map;
                this.name = name;
            }
            static new(map, name) {
                return new Type(map, name);
            }
            of(value) { return new Transaction.Effect(this, value); }
            toString() { return "Effect" + (this.name ? ":" + this.name : ""); }
        }
        Effect.Type = Type;
    })(Effect = Transaction.Effect || (Transaction.Effect = {}));
;return Transaction})(Transaction);
function selCx(config, doc, changes) {
    let newDoc;
    return { get doc() { return newDoc || (newDoc = changes.apply(doc)); }, config };
}
function mergeTransaction(state, a, b) {
    let changes = a.changes.compose(b.changes);
    return {
        changes,
        selection: b.selection || (a.selection && a.selection.map(b.changes, selCx(state.config, state.doc, changes))),
        effects: Transaction.Effect.mapEffects(a.effects, b.changes).concat(b.effects),
        annotations: a.annotations.length ? a.annotations.concat(b.annotations) : b.annotations,
        scrollIntoView: a.scrollIntoView || b.scrollIntoView
    };
}
function resolveTransactionInner(state, after, spec) {
    let { changes, sequential } = spec;
    if (after && after.empty)
        after = null;
    let doc = after && sequential ? after.apply(state.doc) : state.doc;
    if (!(changes instanceof ChangeSet))
        changes = ChangeSet.create(doc, changes || []);
    let effects = asArray(spec.effects), annotations = asArray(spec.annotations);
    if (spec.userEvent)
        annotations = annotations.concat(Transaction.userEvent.of(spec.userEvent));
    let selection = !spec.selection ? undefined
        : spec.selection instanceof GardSelection ? spec.selection
            : typeof spec.selection == "function" ? spec.selection({ doc: changes.apply(doc), config: state.config }, changes) ?? undefined
                : GardSelection.Text.create(spec.selection);
    if (after && !sequential) {
        if (selection) {
            let { a, b } = ChangeSet.transform(state.doc, after, changes);
            selection = selection.map(a, selCx(state.config, doc, a));
            changes = b;
        }
        else {
            changes = changes.transform(state.doc, after);
        }
        effects = Transaction.Effect.mapEffects(effects, after);
    }
    return { changes, selection, effects, annotations, scrollIntoView: !!spec.scrollIntoView };
}
function resolveTransaction(state, spec) {
    let s = resolveTransactionInner(state, null, spec);
    let extenders = state.facet(Transaction.extender), tr = Transaction.create(state, s);
    for (let i = extenders.length - 1; i >= 0; i--) {
        let extension = extenders[i](tr);
        if (extension) {
            s = mergeTransaction(state, s, resolveTransactionInner(state, tr.changes, extension));
            tr = Transaction.create(state, s);
        }
    }
    return tr;
}
const none$1 = [];
function asArray(value) {
    return value == null ? none$1 : Array.isArray(value) ? value : [value];
}

let policy = null;
function trustedHTML(html) {
    let trustedTypes = typeof window == "object" && window.trustedTypes;
    if (!trustedTypes)
        return html;
    if (!policy) {
        if (policy = trustedTypes.defaultPolicy)
            try {
                return policy.createHTML(html);
            }
            catch { }
        policy = trustedTypes.createPolicy("WordgardParser", { createHTML: (s) => s });
    }
    return policy.createHTML(html);
}
function readHTML(html) {
    if (typeof document != "object" || !document.implementation)
        throw new Error("Trying to parse an HTML string in a non-browser context.");
    let detachedDoc = document.implementation.createHTMLDocument("title");
    let elt = detachedDoc.createElement("div");
    elt.innerHTML = trustedHTML(html);
    return elt;
}

let nextID = 0;
const none = [];
function readDoc(schema, config, doc) {
    if (!doc)
        return schema.doc(schema.docTag.type.canBeEmpty ? [] : [
            schema.createAndFill(schema.defaultContentTag(schema.docTag.type))
        ]);
    if (doc instanceof Plot.Doc)
        return doc.schema == schema ? doc : schema.doc(doc.content);
    if (typeof doc == "function")
        return doc(schema);
    if (typeof doc == "string")
        doc = readHTML(doc);
    let { nodeType } = doc;
    if (nodeType === 1 || nodeType === 11)
        return parse(schema, doc, {
            ruleSet: getParseRules(config, schema)
        });
    return schema.docFromJSON(doc);
}
class GardState {
    config;
    _doc;
    _selection;
    values;
    status;
    computeSlot;
    resolvedSel = null;
    trackAccess = null;
    static create(spec) {
        let config = spec.config instanceof GardState.Configuration ? spec.config
            : GardState.Configuration.resolve(spec.config || [], new Map);
        let schema = config.schema;
        if (!schema) {
            if (spec.doc instanceof Plot.Doc)
                schema = spec.doc.schema;
            else
                throw new SchemaError(`No document plot provided, unable to create schema`);
        }
        let doc = readDoc(schema, config, spec.doc);
        let selection = !spec.selection ? cursorAtStart({ doc, config })
            : typeof spec.selection == "function" ? spec.selection({ doc, config })
                : spec.selection instanceof GardSelection ? spec.selection
                    : GardSelection.Text.create(spec.selection);
        return GardState.fromConfig(config, doc, selection);
    }
    constructor(
    config, _doc, _selection, 
    values, computeSlot, tr) {
        this.config = config;
        this._doc = _doc;
        this._selection = _selection;
        this.values = values;
        this.status = config.statusTemplate.slice();
        this.computeSlot = computeSlot;
        if (tr)
            tr._state = this;
        for (let i = 0; i < this.config.dynamicSlots.length; i++)
            ensureAddr(this, i << 1);
        this.computeSlot = null;
    }
    get doc() {
        if (this.trackAccess)
            addValue(this.trackAccess, "doc");
        return this._doc;
    }
    get schema() {
        if (this.trackAccess)
            addValue(this.trackAccess, "schema");
        return this._doc.schema;
    }
    get selection() {
        if (this.trackAccess)
            addValue(this.trackAccess, "selection");
        return this._selection;
    }
    get sel() {
        return this.resolvedSel || (this.resolvedSel = this.selection.resolve(this.doc));
    }
    field(field, require = true) {
        let addr = this.config.address[field.id];
        if (addr == null) {
            if (require)
                throw new RangeError("Field is not present in this state");
            return field instanceof GardState.Field ? undefined : field.value(this);
        }
        let track = this.trackAccess;
        if (track) {
            addValue(track, field);
            track = null;
        }
        ensureAddr(this, addr);
        if (track)
            this.trackAccess = track;
        return getAddr(this, addr);
    }
    facet(facet) {
        if (this.trackAccess)
            addValue(this.trackAccess, facet);
        let addr = this.config.address[facet.id];
        if (addr == null)
            return facet.default;
        ensureAddr(this, addr);
        return getAddr(this, addr);
    }
    update(spec) {
        return resolveTransaction(this, spec);
    }
    applyTransaction(tr) {
        let conf = this.config, { base, compartments } = conf;
        for (let effect of tr.effects) {
            if (effect.is(GardState.Compartment.reconfigureCompartment)) {
                if (conf) {
                    compartments = new Map;
                    conf.compartments.forEach((val, key) => compartments.set(key, val));
                    conf = null;
                }
                compartments.set(effect.value.compartment, effect.value.extension);
            }
            else if (effect.is(GardState.reconfigure)) {
                conf = null;
                base = effect.value;
            }
            else if (effect.is(GardState.appendConfig)) {
                conf = null;
                base = asArray(base).concat(effect.value);
            }
        }
        let startValues, doc = tr.newDoc;
        if (!conf) {
            conf = GardState.Configuration.resolve(base, compartments, this);
            let intermediateState = new GardState(conf, this.doc, this.selection, conf.dynamicSlots.map(() => null), (state, slot) => slot.reconfigure(state, this), null);
            startValues = intermediateState.values;
            if (conf.staticFacet(GardState.schemaElement) != this.facet(GardState.schemaElement)) {
                let schema = conf.schema;
                if (schema)
                    doc = schema.doc(doc.content);
            }
        }
        else {
            startValues = tr.startState.values.slice();
        }
        new GardState(conf, doc, tr.newSelection, startValues, (state, slot) => slot.update(state, tr), tr);
    }
    recordAccess(slots, f) {
        let prev = this.trackAccess;
        this.trackAccess = slots;
        let result = f(this);
        this.trackAccess = prev;
        return result;
    }
    textblockMap(node) {
        return TextblockMap.get(this, node.start, node.node);
    }
    toJSON(fields) {
        let result = {
            doc: this.doc.toJSON(),
            selection: this.selection.toJSON(this)
        };
        if (fields)
            for (let prop in fields) {
                let value = fields[prop];
                if (value instanceof GardState.Field && this.config.address[value.id] != null)
                    result[prop] = value.spec.toJSON(this.field(fields[prop]), this);
            }
        return result;
    }
    static fromJSON(json, extensions, fields) {
        if (!json)
            throw new ValidationError("Invalid JSON representation for GardState");
        let fieldInit = [];
        if (fields)
            for (let prop in fields) {
                if (Object.prototype.hasOwnProperty.call(json, prop)) {
                    let field = fields[prop], value = json[prop];
                    fieldInit.push(field.init(state => field.spec.fromJSON(value, state)));
                }
            }
        let config = GardState.Configuration.create([extensions, fieldInit]);
        let schema = config.schema;
        if (!schema)
            throw new SchemaError("No document plot provided to GardState.fromJSON");
        let doc = schema.docFromJSON(json.doc);
        return GardState.fromConfig(config, doc, GardSelection.fromJSON({ config, doc }, json.selection));
    }
    static fromConfig(config, doc, selection) {
        selection.check(config, doc);
        return new GardState(config, doc, selection, config.dynamicSlots.map(() => null), (state, slot) => slot.create(state), null);
    }
    get readOnly() { return this.facet(GardState.readOnly); }
    get textLTR() { return this.config.textLTR; }
    textblockLTR(plot) { return this.config.textblockLTR(plot); }
    isAtom(type) { return this.config.isAtom(type); }
    wordAt(pos, bias) {
        let group = this.groupAt(pos, bias);
        return group && group.type == "word" ? group : null;
    }
    groupAt(pos, bias = 0) {
        let block = this.doc.resolve(pos).textblockParent;
        return block && groupAt(this.textblockMap(block), pos, bias);
    }
    get parseRules() { return this.field(parseRules, false); }
    static reconfigure = /*@__PURE__*/Transaction.Effect.define({ name: "reconfigure" });
    static appendConfig = /*@__PURE__*/Transaction.Effect.define({ name: "appendConfig" });
}
;GardState = /*@__PURE__*/(function (GardState) {
    class Field {
        id;
        createF;
        updateF;
        compareF;
        spec;
        provides = undefined;
        constructor(
        id, createF, updateF, compareF, 
        spec) {
            this.id = id;
            this.createF = createF;
            this.updateF = updateF;
            this.compareF = compareF;
            this.spec = spec;
            this.name = spec.name || null;
        }
        static define(config) {
            let field = new Field(nextID++, config.create, config.update, config.compare || ((a, b) => a === b), config);
            if (config.provide)
                field.provides = config.provide(field);
            return field;
        }
        name;
        create(state) {
            let init = state.facet(initField).find(i => i.field == this);
            return (init?.create || this.createF)(state);
        }
        slot(addresses) {
            let idx = addresses[this.id] >> 1;
            return {
                create: (state) => {
                    state.values[idx] = this.create(state);
                    return 1;
                },
                update: (state, tr) => {
                    let oldVal = state.values[idx];
                    let value = this.updateF(oldVal, tr);
                    if (this.compareF(oldVal, value))
                        return 0;
                    state.values[idx] = value;
                    return 1;
                },
                reconfigure: (state, oldState) => {
                    if (oldState.config.address[this.id] != null) {
                        state.values[idx] = oldState.field(this);
                        return 0;
                    }
                    state.values[idx] = this.create(state);
                    return 1;
                }
            };
        }
        get extension() { return this; }
        init(create) {
            return [this, initField.of({ field: this, create })];
        }
        toString() { return "Field" + (this.name ? ":" + this.name : ""); }
    }
    GardState.Field = Field;
    (function (Field) {
        class Derived {
            value;
            compareF;
            name;
            id = nextID++;
            dependencies = [];
            constructor(
            value, compareF, 
            name) {
                this.value = value;
                this.compareF = compareF;
                this.name = name;
            }
            static define(compute, spec = {}) {
                return new Derived(compute, spec.compare || ((a, b) => a === b), spec.name || null);
            }
            get extension() { return this; }
            slot(addresses) {
                let idx = addresses[this.id] >> 1;
                let depSet = new DependencySet;
                return {
                    create: state => {
                        state.values[idx] = state.recordAccess(this.dependencies, this.value);
                        return 1;
                    },
                    update: (state, tr) => {
                        depSet.update(this.dependencies, addresses);
                        if ((depSet.doc && tr.docChanged) || (depSet.sel && (tr.docChanged || tr.selection)) ||
                            (depSet.schema && tr.startState.schema != state.schema) || ensureAll(state, depSet.addrs)) {
                            let newVal = state.recordAccess(this.dependencies, this.value);
                            if (!this.compareF(newVal, state.values[idx])) {
                                state.values[idx] = newVal;
                                return 1;
                            }
                        }
                        return 0;
                    },
                    reconfigure: (state, oldState) => {
                        let newVal, oldAddr = oldState.config.address[this.id];
                        if (oldAddr != null) {
                            let oldVal = getAddr(oldState, oldAddr);
                            if (this.dependencies.every(dep => {
                                return dep instanceof GardState.Facet ? oldState.facet(dep) === state.facet(dep)
                                    : dep instanceof GardState.Field ? oldState.field(dep, false) == state.field(dep, false)
                                        : true;
                            }) || this.compareF(newVal = state.recordAccess(this.dependencies, this.value), oldVal)) {
                                state.values[idx] = oldVal;
                                return 0;
                            }
                        }
                        else {
                            newVal = state.recordAccess(this.dependencies, this.value);
                        }
                        state.values[idx] = newVal;
                        return 1;
                    }
                };
            }
            toString() { return "Field.Derived" + (this.name ? ":" + this.name : ""); }
        }
        Field.Derived = Derived;
    })(Field = GardState.Field || (GardState.Field = {}));
    class Facet {
        combine;
        compareInput;
        compare;
        isStatic;
        name;
        id = nextID++;
        default;
        extensions;
        constructor(
        combine, 
        compareInput, 
        compare, 
        isStatic, enables, 
        name) {
            this.combine = combine;
            this.compareInput = compareInput;
            this.compare = compare;
            this.isStatic = isStatic;
            this.name = name;
            this.default = combine(none);
            this.extensions = typeof enables == "function" ? enables(this) : enables;
        }
        get reader() { return this; }
        static define(config = {}) {
            return new GardState.Facet(config.combine || ((a) => a), config.compareInput || ((a, b) => a === b), config.compare || (!config.combine ? sameArray : (a, b) => a === b), !!config.static, config.enables, config.name || null);
        }
        of(value) {
            return new FacetProvider(this, nextID++, 1, value);
        }
        derive(get) {
            if (this.isStatic)
                throw new Error("Can't derive a static facet");
            let field = Field.Derived.define(get, { compare: this.compareInput });
            return [field, new FacetProvider(this, field.id, 0, null)];
        }
        deriveN(get) {
            if (this.isStatic)
                throw new Error("Can't derive a static facet");
            let field = Field.Derived.define(get, { compare: (a, b) => compareArray(a, b, this.compareInput) });
            return [field, new FacetProvider(this, field.id, 2, null)];
        }
        from(field, get) {
            if (this.isStatic)
                throw new Error("Can't derive a static facet");
            if (!get)
                return new FacetProvider(this, field.id, 0, null);
            return this.derive(s => get(s.field(field)));
        }
        tag;
        toString() { return "Facet" + (this.name ? ":" + this.name : ""); }
    }
    GardState.Facet = Facet;
    (function (Facet) {
        function combineConfig(configs, defaults,        combine = {}) {
            let result = {};
            for (let config of configs)
                for (let key of Object.keys(config)) {
                    let value = config[key], current = result[key];
                    if (current === undefined)
                        result[key] = value;
                    else if (current === value || value === undefined) ;                    else if (Object.hasOwnProperty.call(combine, key))
                        result[key] = combine[key](current, value);
                    else
                        throw new Error("Config merge conflict for field " + key);
                }
            for (let key in defaults)
                if (result[key] === undefined)
                    result[key] = defaults[key];
            return result;
        }
        Facet.combineConfig = combineConfig;
    })(Facet = GardState.Facet || (GardState.Facet = {}));
    class Configuration {
        base;
        compartments;
        dynamicSlots;
        address;
        staticValues;
        facets;
        statusTemplate = [];
        constructor(
        base, 
        compartments, 
        dynamicSlots, 
        address, 
        staticValues, 
        facets) {
            this.base = base;
            this.compartments = compartments;
            this.dynamicSlots = dynamicSlots;
            this.address = address;
            this.staticValues = staticValues;
            this.facets = facets;
            while (this.statusTemplate.length < dynamicSlots.length)
                this.statusTemplate.push(0);
        }
        staticFacet(facet) {
            if (!facet.isStatic)
                throw new Error("Only static facets can be accessed from a configuration");
            let addr = this.address[facet.id];
            return addr == null ? facet.default : this.staticValues[addr >> 1];
        }
        static resolve(base, compartments, oldState) {
            let fields = [];
            let facets = Object.create(null);
            let newCompartments = new Map();
            for (let ext of flatten(base, compartments, newCompartments)) {
                if (ext instanceof FacetProvider)
                    (facets[ext.facet.id] || (facets[ext.facet.id] = [])).push(ext);
                else
                    fields.push(ext);
            }
            let address = Object.create(null);
            let staticValues = [];
            let dynamicSlots = [];
            for (let field of fields) {
                address[field.id] = dynamicSlots.length << 1;
                dynamicSlots.push(a => field.slot(a));
            }
            let oldFacets = oldState?.config.facets;
            for (let id in facets) {
                let providers = facets[id], facet = providers[0].facet;
                let oldProviders = oldFacets && oldFacets[id] || none;
                if (providers.every(p => p.flags & 1)) {
                    address[facet.id] = (staticValues.length << 1) | 1;
                    if (sameArray(oldProviders, providers)) {
                        staticValues.push(oldState.facet(facet));
                    }
                    else {
                        let value = facet.combine(providers.map(p => p.value));
                        staticValues.push(oldState && facet.compare(value, oldState.facet(facet)) ? oldState.facet(facet) : value);
                    }
                }
                else {
                    for (let p of providers) {
                        if (p.flags & 1) {
                            address[p.id] = (staticValues.length << 1) | 1;
                            staticValues.push(p.value);
                        }
                    }
                    address[facet.id] = dynamicSlots.length << 1;
                    dynamicSlots.push(a => dynamicFacetSlot(a, facet, providers));
                }
            }
            let dynamic = dynamicSlots.map(f => f(address));
            return new GardState.Configuration(base, newCompartments, dynamic, address, staticValues, facets);
        }
        static create(extensions) {
            return GardState.Configuration.resolve(extensions, new Map);
        }
        get schema() {
            let elts = this.staticFacet(GardState.schemaElement);
            if (!elts.some(elt => elt instanceof Plot.Type && elt.isDoc))
                return null;
            return Schema.define(elts);
        }
        get textLTR() { return this.staticFacet(GardState.textLTR); }
        textblockLTR(plot) {
            for (let f of this.staticFacet(GardState.textblockLTR)) {
                let result = f(plot);
                if (result != null)
                    return result;
            }
            return this.textLTR;
        }
        get visualCursorMotion() { return this.staticFacet(GardState.visualCursorMotion); }
        isAtom(type) {
            return type.isLeaf || (this.staticFacet(GardState.isAtom).get(type) ?? type.isAtom);
        }
    }
    GardState.Configuration = Configuration;
    function flatten(extension, compartments, newCompartments) {
        let result = [[], [], [], [], []];
        let seen = new Map();
        function inner(ext, prec) {
            let known = seen.get(ext);
            if (known != null) {
                if (known <= prec)
                    return;
                let found = result[known].indexOf(ext);
                if (found > -1)
                    result[known].splice(found, 1);
                if (ext instanceof CompartmentInstance)
                    newCompartments.delete(ext.compartment);
            }
            seen.set(ext, prec);
            if (Array.isArray(ext)) {
                for (let e of ext)
                    inner(e, prec);
            }
            else if (ext instanceof CompartmentInstance) {
                if (newCompartments.has(ext.compartment))
                    throw new RangeError(`Duplicate use of compartment in extensions`);
                let content = compartments.get(ext.compartment) || ext.inner;
                newCompartments.set(ext.compartment, content);
                inner(content, prec);
            }
            else if (ext instanceof PrecExtension) {
                inner(ext.inner, ext.prec);
            }
            else if (ext instanceof GardState.Field) {
                result[prec].push(ext);
                if (ext.provides)
                    inner(ext.provides, prec);
            }
            else if (ext instanceof GardState.Field.Derived) {
                result[prec].push(ext);
            }
            else if (ext instanceof FacetProvider) {
                result[prec].push(ext);
                if (ext.facet.extensions)
                    inner(ext.facet.extensions, 2);
            }
            else {
                let content = ext.extension;
                if (!content)
                    throw new Error(`Unrecognized extension value in extension set (${ext}). This sometimes happens because multiple instances of wordgard/state are loaded, breaking instanceof checks.`);
                inner(content, prec);
            }
        }
        inner(extension, 2);
        return result.reduce((a, b) => a.concat(b));
    }
    GardState.prec = {
        highest: mkPrec(0, "Highest"),
        high: mkPrec(1, "High"),
        default: mkPrec(2, "Default"),
        low: mkPrec(3, "Low"),
        lowest: mkPrec(4, "Lowest")
    };
    class Compartment {
        name;
        constructor(
        name) {
            this.name = name;
        }
        static define(name) { return new Compartment(name || null); }
        of(ext) { return new CompartmentInstance(this, ext); }
        reconfigure(content) {
            return GardState.Compartment.reconfigureCompartment.of({ compartment: this, extension: content });
        }
        get(state) {
            return state.config.compartments.get(this);
        }
        static reconfigureCompartment = Transaction.Effect.define({ name: "reconfigureCompartment" });
        toString() { return "Compartment" + (this.name ? ":" + this.name : ""); }
    }
    GardState.Compartment = Compartment;
    GardState.schemaElement = GardState.Facet.define({
        name: "schemaElement",
        combine: values => values.reduce((set, elt) => set.concat(elt), none),
        static: true
    });
    GardState.readOnly = GardState.Facet.define({
        name: "readOnly",
        combine: values => values.length ? values[0] : false
    });
    GardState.textLTR = GardState.Facet.define({
        name: "textLTR",
        combine: values => values.length ? values[0] : true,
        static: true
    });
    GardState.textblockLTR = GardState.Facet.define({
        name: "textblockLTR",
        static: true
    });
    GardState.visualCursorMotion = GardState.Facet.define({
        name: "visualCursorMotion",
        combine(values) { return !values.length ? true : values[0]; },
        static: true
    });
    GardState.isAtom = GardState.Facet.define({
        name: "isAtom",
        static: true,
        combine(inputs) {
            let map = new Map();
            for (let i = inputs.length - 1; i >= 0; i--)
                map.set(inputs[i][0], inputs[i][1]);
            return map;
        }
    });
;return GardState})(GardState);
const initField = /*@__PURE__*/GardState.Facet.define({
    name: "init",
    static: true
});
function addValue(set, value) {
    if (set.indexOf(value) < 0)
        set.push(value);
}
function mkPrec(value, name) {
    return (ext) => new PrecExtension(ext, value, name);
}
class PrecExtension {
    inner;
    prec;
    name;
    constructor(inner, prec, name) {
        this.inner = inner;
        this.prec = prec;
        this.name = name;
    }
    extension;
    toString() { return `Prec.${this.name}(${this.inner})`; }
}
function sameArray(a, b) {
    return a == b || a.length == b.length && a.every((e, i) => e === b[i]);
}
class DependencySet {
    doc = false;
    sel = false;
    schema = false;
    addrs = [];
    count = 0;
    update(deps, addresses) {
        while (this.count < deps.length) {
            let dep = deps[this.count++];
            if (dep === "doc")
                this.doc = true;
            else if (dep === "selection")
                this.sel = true;
            else if (dep === "schema")
                this.schema = true;
            else if (((addresses[dep.id] ?? 1) & 1) == 0)
                this.addrs.push(addresses[dep.id]);
        }
    }
}
class FacetProvider {
    facet;
    id;
    flags;
    value;
    extension;    constructor(facet, 
    id, flags, 
    value) {
        this.facet = facet;
        this.id = id;
        this.flags = flags;
        this.value = value;
    }
    toString() { return `${this.facet}(${this.flags & 1 ? debugString(this.value) : "dynamic"})`; }
}
function compareArray(a, b, compare) {
    if (a.length != b.length)
        return false;
    for (let i = 0; i < a.length; i++)
        if (!compare(a[i], b[i]))
            return false;
    return true;
}
function ensureAll(state, addrs) {
    let changed = false;
    for (let addr of addrs)
        if (ensureAddr(state, addr) & 1)
            changed = true;
    return changed;
}
function dynamicFacetSlot(addresses, facet, providers) {
    let providerAddrs = providers.map(p => addresses[p.id]);
    let dynamic = providerAddrs.filter(p => !(p & 1));
    let idx = addresses[facet.id] >> 1;
    function get(state) {
        let values = [];
        for (let i = 0; i < providerAddrs.length; i++) {
            let value = getAddr(state, providerAddrs[i]);
            if (providers[i].flags & 2)
                for (let val of value)
                    values.push(val);
            else
                values.push(value);
        }
        return facet.combine(values);
    }
    return {
        create(state) {
            for (let addr of providerAddrs)
                ensureAddr(state, addr);
            state.values[idx] = get(state);
            return 1;
        },
        update(state, tr) {
            if (!ensureAll(state, dynamic))
                return 0;
            let value = get(state);
            if (facet.compare(value, state.values[idx]))
                return 0;
            state.values[idx] = value;
            return 1;
        },
        reconfigure(state, oldState) {
            let depChanged = ensureAll(state, providerAddrs);
            let oldProviders = oldState.config.facets[facet.id], oldValue = oldState.facet(facet);
            if (oldProviders && !depChanged && sameArray(providers, oldProviders)) {
                state.values[idx] = oldValue;
                return 0;
            }
            let value = get(state);
            if (facet.compare(value, oldValue)) {
                state.values[idx] = oldValue;
                return 0;
            }
            state.values[idx] = value;
            return 1;
        }
    };
}
function ensureAddr(state, addr) {
    if (addr & 1)
        return 2;
    let idx = addr >> 1;
    let status = state.status[idx];
    if (status == 4)
        throw new Error("Cyclic dependency between fields and/or facets");
    if (status & 2)
        return status;
    state.status[idx] = 4;
    let changed = state.computeSlot(state, state.config.dynamicSlots[idx]);
    return state.status[idx] = 2 | changed;
}
function getAddr(state, addr) {
    return addr & 1 ? state.config.staticValues[addr >> 1] : state.values[addr >> 1];
}
class CompartmentInstance {
    compartment;
    inner;
    constructor(compartment, inner) {
        this.compartment = compartment;
        this.inner = inner;
    }
    extension;
    toString() { return `${this.compartment}(${this.inner})`; }
}
GardSelection = /*@__PURE__*/(GardSelection => {GardSelection.selectionType = GardState.Facet.define({
    name: "selectionType",
    combine(values) {
        let types = [GardSelection.Text.type, GardSelection.Node.type, ...values];
        for (let i = 0; i < types.length; i++)
            for (let j = i + 1; j < types.length; j++) {
                if (types[i].tag == types[j].tag)
                    throw new Error("Duplicate selection JSON tag: " + types[i].tag);
            }
        return types;
    },
    static: true
}); return GardSelection})(GardSelection);
Transaction = /*@__PURE__*/(Transaction => {Transaction.extender = GardState.Facet.define({ name: "extender" }); return Transaction})(Transaction);
Transaction = /*@__PURE__*/(Transaction => {Transaction.appender = GardState.Facet.define({ name: "appender" }); return Transaction})(Transaction);
function getParseRules(config, schema) {
    let base = parse.Rule.Set.fromSchema(schema);
    let add = config.staticFacet(GardState.parseRule);
    return add.length ? parse.Rule.Set.of(base.rules.concat(add)) : base;
}
const parseRules = /*@__PURE__*/GardState.Field.Derived.define(state => {
    return getParseRules(state.config, state.schema);
});
GardState = /*@__PURE__*/(GardState => {GardState.parseRule = GardState.Facet.define({ static: true, enables: parseRules }); return GardState})(GardState);

function scanChanges(changes, docA, docB, corrections) {
    let buckets = [[], [], []], [childList, content, marks] = buckets;
    for (let c of corrections)
        buckets[c.event].push(c);
    let newNode = childList.concat(content).concat(marks);
    let plan = [];
    let matchedContent = new Set, matchedChildList = new Set, inserted = new Set;
    let { schema } = docB;
    let changeWalker = {
        enterPlot(node, pos, parent, index) {
            matchedContent.add(pos);
            matchedChildList.add(pos);
            inserted.add(pos);
            this.skip(node, pos, parent, index);
        },
        skip(node, pos, parent, index) {
            if (node.isPlot)
                for (let correction of newNode)
                    if (schema.matchNode(node.type, correction.query))
                        plan.push({ node: Pos.Plot.create(parent, node, pos, index), correction });
        },
        leavePlot() { }
    };
    let markWalker = marks.length ? {
        enterPlot(node, pos, parent, index) {
            this.skip(node, pos, parent, index);
        },
        skip(node, pos, parent, index) {
            for (let correction of marks)
                if (schema.matchNode(node.type, correction.query))
                    plan.push({ node: Pos.Node.create(parent, node, pos, index), correction });
        },
        leavePlot() { }
    } : undefined;
    let posA = docA.resolve(0), posB = docB.resolve(0);
    for (let i = 0, { sections } = changes, offA = 0; i < sections.length;) {
        let len = sections[i++], ins = sections[i++];
        if (ins == -2) {
            offA += len;
            posB = posB.advance(len, markWalker);
        }
        else if (ins == -1) {
            if (i == sections.length)
                break;
            offA += len;
            posB = posB.advance(len);
        }
        else {
            if (content.length)
                for (let { parent } = posB;; parent = parent.parent) {
                    if (matchedContent.has(parent.start - 1))
                        break;
                    for (let correction of content)
                        if (schema.matchNode(parent.type, correction.query))
                            plan.push({ node: parent, correction });
                    matchedContent.add(parent.start - 1);
                    if (!parent.parent)
                        break;
                }
            let endA = offA + len, endB = posB.pos + ins;
            if (childList.length) {
                if (posA.pos < offA)
                    posA = posA.advance(offA - posA.pos);
                let sawNew = false;
                for (let parB = posB.parent, parA = posA.parent;; parB = parB.parent, parA = parA && parA.parent) {
                    let pos = parB.start - 1;
                    if (!matchedChildList.has(pos)) {
                        for (let correction of childList)
                            if (schema.matchNode(parB.type, correction.query))
                                plan.push({ node: parB, correction });
                        matchedChildList.add(pos);
                    }
                    if (inserted.has(pos))
                        sawNew = true;
                    if (!parB.parent)
                        break;
                    let inChildB = posB.pos > parB.start && endB < parB.end;
                    let inChildA = !sawNew && parA && parA.type == parB.type && offA > parA.start && endA < parA.end;
                    if (inChildA && inChildB)
                        break;
                }
            }
            offA = endA;
            posB = posB.walk(ins, changeWalker);
        }
    }
    return plan;
}
const corrections = /*@__PURE__*/GardState.Facet.define({ name: "corrections" });
const planCache = /*@__PURE__*/(() => new WeakMap())();
class Correction {
    event;
    query;
    correct;
    extension;
    constructor(
    event, 
    query, 
    correct) {
        this.event = event;
        this.query = query;
        this.correct = correct;
        this.extension = [
            corrections.of(this),
            Transaction.extender.of(tr => this.extend(tr))
        ];
    }
    extend(tr) {
        if (!tr.docChanged || tr.annotation(Transaction.remote))
            return null;
        let plan = planCache.get(tr);
        if (!plan)
            planCache.set(tr, plan = scanChanges(tr.changes, tr.startState.doc, tr.newDoc, tr.startState.facet(corrections)));
        let changes;
        for (let elt of plan)
            if (elt.correction == this) {
                let change = this.correct(elt.node);
                if (change) {
                    let set = ChangeSet.create(tr.newDoc, change);
                    changes = changes ? changes.merge(tr.newDoc, set) : set;
                }
            }
        return changes ? { changes, sequential: true } : null;
    }
    scan(state) {
        let changes;
        state.doc.iterate((node, pos) => {
            if (state.schema.matchNode(node.type, this.query) && (this.event == 2 || node.isPlot)) {
                let change = this.correct(state.doc.resolveNode(pos));
                if (change) {
                    let set = ChangeSet.create(state.doc, change);
                    changes = changes ? changes.merge(state.doc, set) : set;
                }
            }
        });
        if (changes)
            return state.update({ changes });
        return null;
    }
    static onChildList(query, correct) {
        return new Correction(0, query, correct);
    }
    static onContent(query, correct) {
        return new Correction(1, query, correct);
    }
    static onMarks(query, correct) {
        return new Correction(2, query, correct);
    }
    static check(changes, docA, docB, corrections) {
        if (!corrections.length || changes.empty)
            return null;
        let plan = scanChanges(changes, docA, docB, corrections), changed = null;
        for (let c of corrections)
            for (let elt of plan)
                if (elt.correction == c) {
                    let change = c.correct(elt.node);
                    if (change) {
                        let set = ChangeSet.create(docB, change);
                        changed = changed ? changed.merge(docB, set) : set;
                    }
                }
        return changed;
    }
    toString() { return `Correction(${Node.queryToString(this.query)})`; }
}

export { BidiSpan, Correction, GardSelection, GardState, TextblockMap, Transaction, trustedHTML };
