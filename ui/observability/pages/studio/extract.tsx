import { useState } from "react";
import { TextArea } from "../../kit";
import { extract } from "../../../../src/automation/extract";
export function Extract() {
  const [text, update] = useState("0 R name=ether1 mtu=1500\n1 name=ether2 mtu=1400");
  const [template, edit] = useState('{"select":["name","mtu"],"limit":25}');
  let result;
  try {
    result = extract({ text, query: JSON.parse(template) });
  } catch {
    result = null;
  }
  return (
    <section>
      <h2>RouterOS extraction bench</h2>
      <p>
        Paste sanitized print output. Edit a reusable fleet query to preview the result locally.
      </p>
      <div className="studio-pair">
        <TextArea
          label="RouterOS text"
          value={text}
          mono
          rows={9}
          onChange={update}
          maxLength={100000}
        />
        <TextArea
          label="Query template · JSON"
          value={template}
          onChange={edit}
          mono
          rows={9}
          maxLength={4096}
        />
      </div>
      {result ? (
        <>
          <h3>
            {result.format} · {result.matched} matched · {result.columns.join(", ")}
          </h3>
          <TextArea
            label="Structured rows"
            value={JSON.stringify(result.rows, null, 2)}
            readOnly
            mono
            rows={10}
            onChange={() => {}}
          />
        </>
      ) : (
        <p role="alert">Check the input and JSON query fields.</p>
      )}
    </section>
  );
}
