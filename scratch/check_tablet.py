import re

with open("css/style.css") as f:
    text = f.read()

clean = re.sub(r"/\*.*?\*/", "", text, flags=re.DOTALL)

def parse_blocks(css_text, current_media="all"):
    pos = 0
    length = len(css_text)
    rules = []
    while pos < length:
        while pos < length and css_text[pos].isspace():
            pos += 1
        if pos >= length:
            break
        brace_pos = css_text.find("{", pos)
        if brace_pos == -1:
            break
        header = css_text[pos:brace_pos].strip()
        count = 1
        curr = brace_pos + 1
        while curr < length and count > 0:
            if css_text[curr] == "{":
                count += 1
            elif css_text[curr] == "}":
                count -= 1
            curr += 1
        body = css_text[brace_pos+1:curr-1].strip()
        pos = curr
        if header.startswith("@media"):
            rules.extend(parse_blocks(body, header))
        elif header.startswith("@supports"):
            rules.extend(parse_blocks(body, current_media))
        elif not header.startswith("@"):
            rules.append((current_media, header, body))
    return rules

rules = parse_blocks(clean)

for media, header, body in rules:
    if any(m in media for m in ["1023", "768", "1024"]):
        if any(w in header for w in ["btn", "budgets", "toolbar", "header"]):
            print(f"[{media}] {header[:70]} -> {body[:100]}")
