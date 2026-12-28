const serverTitleLimit = 80;

function dropPartialWord(text: string): string {
  return text.replace(/\s+\S*$/u, '').replace(/[\s,;:(]+$/u, '');
}

export function wholeTitle(title: string): string {
  return Array.from(title).length < serverTitleLimit ? title : `${dropPartialWord(title)}…`;
}

export function shortTitle(title: string, limit: number): string {
  return title.length > limit ? `${dropPartialWord(title.slice(0, limit)).slice(0, limit - 1)}…` : title;
}

export function wholeReviewTitle<Review extends { service: string }>(review: Review): Review {
  return { ...review, service: wholeTitle(review.service) };
}
