type Message = {
  id: string;
  side: "incoming" | "outgoing";
  text: string;
  link?: {
    label: string;
    href: string;
  };
  time: string;
};

const messages: Message[] = [
  {
    id: "handover",
    side: "incoming",
    text: "A handover is ready for SIM 98450 ••• 203 on 18 Mar 2026. Your code is 482913.",
    link: { label: "Open handover", href: "/employee-arrival/index.html?state=verify" },
    time: "9:02 am",
  },
  {
    id: "otp",
    side: "outgoing",
    text: "Your SIM Desk code is 482913. It expires in 10 minutes.",
    time: "9:03 am",
  },
  {
    id: "receipt",
    side: "incoming",
    text: "We received your form for SIM 98450 ••• 203 on 18 Mar 2026.",
    link: { label: "Check approval", href: "/employee-after-submit/index.html?flow=receive&state=waiting" },
    time: "9:08 am",
  },
  {
    id: "approved",
    side: "outgoing",
    text: "SIM 98450 ••• 203 was approved for you on 18 Mar 2026.",
    link: { label: "See my items", href: "/employee-items/index.html" },
    time: "9:14 am",
  },
  {
    id: "due",
    side: "incoming",
    text: "SIM 98450 ••• 203 is due back today, 30 Dec 2026.",
    link: { label: "Return it now", href: "/employee-reminders/index.html?state=due" },
    time: "8:00 am",
  },
  {
    id: "late-3",
    side: "outgoing",
    text: "SIM 98450 ••• 203 is 3 days late on 2 Jan 2027.",
    link: { label: "Choose what to do", href: "/employee-reminders/index.html?state=overdue" },
    time: "8:01 am",
  },
  {
    id: "late-7",
    side: "incoming",
    text: "SIM 98450 ••• 203 is 7 days late and the desk was told on 6 Jan 2027.",
    link: { label: "Respond now", href: "/employee-reminders/index.html?state=not-responding" },
    time: "8:00 am",
  },
  {
    id: "late-14",
    side: "outgoing",
    text: "SIM 98450 ••• 203 is 14 days late and your no-dues certificate is on hold from 13 Jan 2027.",
    link: { label: "Resolve this", href: "/employee-reminders/index.html?state=unreturned" },
    time: "8:00 am",
  },
  {
    id: "returned",
    side: "incoming",
    text: "Your return of SIM 98450 ••• 203 was confirmed on 14 Jan 2027.",
    link: { label: "See my items", href: "/employee-items/index.html" },
    time: "4:42 pm",
  },
];

function App() {
  return (
    <main className="message-canvas" aria-label="SIM Desk WhatsApp message examples">
      <div className="chat-date">Message examples</div>
      <div className="chat-thread">
        {messages.map((message) => (
          <article className={`chat-bubble ${message.side}`} key={message.id}>
            <p>{message.text}</p>
            {message.link && <a href={message.link.href}>{message.link.label}</a>}
            <time>{message.time}</time>
          </article>
        ))}
      </div>
    </main>
  );
}

export default App;
