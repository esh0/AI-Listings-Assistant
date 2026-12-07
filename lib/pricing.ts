import { Zap, Star, Crown } from "lucide-react";

export const PLANS = [
    {
        key: "FREE",
        name: "Free",
        price: "0",
        period: "na zawsze",
        icon: Zap,
        features: [
            "5 generacji / miesiąc",
            "Maks. 3 zdjęcia",
            "4 platformy (OLX, Allegro, FB Marketplace, Vinted)",
            "3 style tonu",
        ],
        retention: "Historia ogłoszeń: 7 dni",
        cta: "Obecny plan",
        highlighted: false,
    },
    {
        key: "STARTER",
        name: "Starter",
        price: "19,99",
        period: "/ miesiąc",
        icon: Star,
        features: [
            "30 generacji / miesiąc",
            "Maks. 5 zdjęć",
            "4 platformy (OLX, Allegro, FB Marketplace, Vinted)",
            "Wszystkie style tonu",
            "Eksport CSV",
        ],
        retention: "Historia ogłoszeń: 180 dni",
        cta: "Wybierz Starter",
        highlighted: false,
    },
    {
        key: "RESELER",
        name: "Reseler",
        price: "49,99",
        period: "/ miesiąc",
        icon: Crown,
        features: [
            "Generowanie hurtowe — wystaw wiele przedmiotów naraz",
            "80 generacji / miesiąc",
            "Maks. 8 zdjęć",
            "7 platform (OLX, Allegro, FB, Vinted + eBay, Amazon, Etsy)",
            "Wszystkie style tonu",
            "Szablony ogłoszeń z własnym formatem",
            "Własny styl tonu (instrukcje dla AI)",
            "Eksport CSV",
            "Priorytetowa generacja",
        ],
        retention: "Historia ogłoszeń: 365 dni",
        cta: "Wybierz Reseler",
        highlighted: true,
        badge: "Najpopularniejszy",
    },
] as const;

export const BOOSTS = [
    { key: "BOOST_10", credits: 10, price: "9,99" },
    { key: "BOOST_30", credits: 30, price: "24,99" },
    { key: "BOOST_60", credits: 60, price: "39,99" },
] as const;
