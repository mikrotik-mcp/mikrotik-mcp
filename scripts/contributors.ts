import { stdin } from "bun";

type Contributor = { login: string; id: number; type: string };

export async function renderContributors(contributors: Contributor[]): Promise<string> {
  const people = contributors.filter(
    ({ login, type }) =>
      type === "User" && !/^(?:claude(?:-?code)?|open-?bot)(?:\[bot\])?$/i.test(login),
  );
  if (!people.length) throw new Error("Refusing to publish an empty contributor list");

  const avatars: string[] = [];
  for (const { id, login } of people) {
    if (!Number.isSafeInteger(id) || id < 1 || !/^[\w-]+$/.test(login)) {
      throw new Error("Invalid GitHub contributor");
    }
    const response = await fetch(`https://avatars.githubusercontent.com/u/${id}?s=128`, {
      signal: AbortSignal.timeout(15_000),
    });
    const mime = response.headers.get("content-type");
    if (!response.ok || !mime || !/^image\/(jpeg|png|webp|gif)$/.test(mime)) {
      throw new Error(`Invalid avatar for ${login} (${response.status})`);
    }
    const image = Buffer.from(await response.arrayBuffer()).toString("base64");
    if (!image) throw new Error(`Empty avatar for ${login}`);
    const index = avatars.length;
    avatars.push(`<g transform="translate(${(index % 12) * 68} ${Math.floor(index / 12) * 68})">
  <title>${login}</title>
  <image width="64" height="64" clip-path="url(#avatar)" href="data:${mime};base64,${image}"/>
  <circle cx="32" cy="32" r="31.5" fill="none" stroke="#808080" stroke-opacity=".3"/>
</g>`);
  }

  const width = Math.min(people.length, 12) * 68 - 4;
  const height = Math.ceil(people.length / 12) * 68 - 4;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
<defs><clipPath id="avatar"><circle cx="32" cy="32" r="32"/></clipPath></defs>
${avatars.join("\n")}
</svg>`;
}

if (import.meta.main) {
  const pages: Contributor[][] = await stdin.json();
  process.stdout.write(`${await renderContributors(pages.flat())}\n`);
}
