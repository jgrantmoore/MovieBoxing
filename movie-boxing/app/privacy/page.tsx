import React from 'react';
import Navbar from "../components/Navbar";
import Footer from '../components/Footer';

export default function PrivacyPolicy() {
    return (
        <div className="min-h-screen bg-slate-950 text-white font-sans selection:bg-red-400 selection:text-black">
            <Navbar />
            
            <div className="max-w-4xl mx-auto px-6 py-24">
                <header className="text-center mb-16">
                    <h1 className="text-5xl font-black uppercase italic tracking-tighter mb-4">
                        Privacy Policy
                    </h1>
                    <p className="text-neutral-500 font-mono text-sm uppercase tracking-widest">
                        Last Updated: April 20, 2026
                    </p>
                </header>

                <div className="space-y-12 bg-neutral-900/40 border border-neutral-800 p-8 md:p-12 rounded-3xl shadow-2xl">
                    
                    <section>
                        <h2 className="text-2xl font-black uppercase italic text-red-600 mb-4 tracking-tight">
                            1. Introduction
                        </h2>
                        <p className="text-neutral-300 leading-relaxed">
                            Welcome to <span className="text-white font-bold">MovieBoxing</span>. We value your privacy and are committed to protecting your personal data. This policy outlines how we handle your information as we grow our fantasy movie league platform.
                        </p>
                    </section>

                    <section>
                        <h2 className="text-2xl font-black uppercase italic text-red-600 mb-4 tracking-tight">
                            2. Data We Collect
                        </h2>
                        <p className="text-neutral-300 mb-4">
                            We collect data to provide a functional and competitive experience:
                        </p>
                        <ul className="list-disc list-inside space-y-2 text-neutral-400 font-medium">
                            <li><span className="text-white">Account Information:</span> Email address and display name (via Google OAuth or manual registration).</li>
                            <li><span className="text-white">Gameplay Data:</span> League participation, movie draft picks, and roster history.</li>
                            <li><span className="text-white">Usage & Cookies:</span> Secure session tokens via NextAuth.js and basic analytics to improve site performance.</li>
                        </ul>
                    </section>

                    <section>
                        <h2 className="text-2xl font-black uppercase italic text-red-600 mb-4 tracking-tight">
                            3. How We Use Your Data
                        </h2>
                        <p className="text-neutral-300 leading-relaxed">
                            Your information is used for core app functionality and platform growth:
                        </p>
                        <div className="grid md:grid-cols-2 gap-4 mt-4">
                            <div className="p-4 bg-neutral-950/50 border border-neutral-800 rounded-xl">
                                <p className="text-xs font-bold text-neutral-500 uppercase mb-1">Identity & Competition</p>
                                <p className="text-sm">To display your name on leaderboards and manage your movie rosters.</p>
                            </div>
                            <div className="p-4 bg-neutral-950/50 border border-neutral-800 rounded-xl">
                                <p className="text-xs font-bold text-neutral-500 uppercase mb-1">Service Improvements</p>
                                <p className="text-sm">To analyze platform usage and deliver account-related updates or premium features.</p>
                            </div>
                        </div>
                    </section>

                    <section>
                        <h2 className="text-2xl font-black uppercase italic text-red-600 mb-4 tracking-tight">
                            4. Sharing & Third-Parties
                        </h2>
                        <p className="text-neutral-300 leading-relaxed mb-4">
                            <span className="text-white font-bold underline decoration-red-600">We do not sell your personal data.</span> To support the platform, we may work with third-party service providers:
                        </p>
                        <ul className="space-y-3 text-sm text-neutral-400">
                            <li><span className="text-white font-bold">Advertising:</span> We may use third-party partners to serve ads. These partners may use cookies to show you relevant content.</li>
                            <li><span className="text-white font-bold">Payments:</span> For premium tiers, financial transactions are handled securely by third-party processors. We do not store your credit card details.</li>
                            <li><span className="text-white font-bold">Infrastructure:</span> Data is stored securely using cloud providers.</li>
                        </ul>
                    </section>

                    <section>
                        <h2 className="text-2xl font-black uppercase italic text-red-600 mb-4 tracking-tight">
                            5. Your Rights & Cookies
                        </h2>
                        <p className="text-neutral-300 leading-relaxed">
                            You may view and edit your account data at any time. By using MovieBoxing, you consent to our use of cookies for authentication and essential site functions. You can manage cookie preferences through your browser settings.
                        </p>
                    </section>

                    {/* MB-023. The line above used to promise deletion on
                        request when there was no way to do it; this says what
                        the mobile app now actually does. */}
                    <section>
                        <h2 className="text-2xl font-black uppercase italic text-red-600 mb-4 tracking-tight">
                            6. Closing Your Account
                        </h2>
                        <p className="text-neutral-300 leading-relaxed mb-4">
                            You can close your account yourself in the MovieBoxing mobile app, under
                            <span className="text-white font-bold"> Settings → Close Account</span>. We remove your
                            email address, username, display name and password, you are signed out on every device,
                            and you cannot sign in again.
                        </p>
                        <p className="text-neutral-400 text-sm leading-relaxed">
                            The teams and movie picks you made stay in their leagues under a former-player name.
                            That is deliberate: removing them would rewrite the standings and take movies off the
                            board for the other players in those leagues, who have not left. Support messages you
                            sent us are kept with the link to your account removed.
                        </p>
                    </section>

                    <section className="pt-8 border-t border-neutral-800">
                        <h2 className="text-xl font-bold text-white mb-2">Questions?</h2>
                        <p className="text-neutral-500 text-sm">
                            Contact the MovieBoxing team at: <span className="text-red-500 font-mono">jgrantmoore17@gmail.com</span>
                        </p>
                    </section>
                </div>

                <div className="mt-12 text-center">
                    <a href="/login" className="text-sm font-bold uppercase tracking-tighter text-neutral-500 hover:text-white transition-colors">
                        ← Back to Login
                    </a>
                </div>
            </div>
            <Footer />
        </div>
    );
}