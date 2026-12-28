const serverTitleLimit = 80;

export function wholeTitle(title: string): string {
  return Array.from(title).length < serverTitleLimit ? title : `${title.replace(/\s+\S*$/u, '').replace(/[\s,;:(]+$/u, '')}…`;
}

export function wholeReviewTitle<Review extends { service: string }>(review: Review): Review {
  return { ...review, service: wholeTitle(review.service) };
}
