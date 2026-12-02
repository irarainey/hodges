import { expect, it } from "vitest";
import { githubLastPage } from "../../src/pulls/pagination";

it("takes the numeric query parameter from the last-page relation only", () => {
  const next = '<?page=2>; rel="next"';
  expect(
    githubLastPage(
      `${next}, </pulls?per_page=100&page=7&sort=updated>; rel="last"`,
    ),
  ).toBe(7);
  for (const link of [
    next,
    '<?page=seven>; rel="last"',
    '<?per_page=7>; rel="last"',
    '</pulls#?page=7>; rel="last"',
  ])
    expect(githubLastPage(link)).toBeNaN();
});
