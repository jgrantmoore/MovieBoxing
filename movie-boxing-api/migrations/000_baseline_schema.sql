--
-- PostgreSQL database dump
--

\restrict iEa1HDRVM5KPe4vOd3NLvUK8LDVzpuztEM7j8MIMkf4ba5VKZcvIEBBTf11hb9r

-- Dumped from database version 18.6 (Debian 18.6-1.pgdg13+2)
-- Dumped by pg_dump version 19.0

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: pg_stat_statements; Type: EXTENSION; Schema: -; Owner: -
--

CREATE EXTENSION IF NOT EXISTS pg_stat_statements WITH SCHEMA public;


--
-- Name: uuid-ossp; Type: EXTENSION; Schema: -; Owner: -
--

CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA public;


--
-- Name: acquisition_type; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.acquisition_type AS ENUM (
    'DRAFT',
    'FREE_AGENT'
);


--
-- Name: trade_status; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.trade_status AS ENUM (
    'Pending',
    'Accepted',
    'Declined',
    'Rescinded'
);


SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: ContactRequests; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ContactRequests" (
    "RequestId" integer NOT NULL,
    "Name" character varying(100) NOT NULL,
    "Email" character varying(255) NOT NULL,
    "Subject" character varying(150),
    "Message" text NOT NULL,
    "CreatedAt" timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    "Status" character varying(20) DEFAULT 'new'::character varying,
    "UserId" integer,
    CONSTRAINT "ContactRequests_Status_check" CHECK ((("Status")::text = ANY ((ARRAY['new'::character varying, 'in_progress'::character varying, 'resolved'::character varying, 'spam'::character varying])::text[])))
);


--
-- Name: ContactRequests_RequestId_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."ContactRequests_RequestId_seq"
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: ContactRequests_RequestId_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."ContactRequests_RequestId_seq" OWNED BY public."ContactRequests"."RequestId";


--
-- Name: DraftPlans; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."DraftPlans" (
    "PlanId" integer NOT NULL,
    "UserId" integer NOT NULL,
    "LeagueId" integer,
    "MovieId" integer NOT NULL,
    "RankOrder" integer NOT NULL,
    "CreatedAt" timestamp without time zone DEFAULT now()
);


--
-- Name: DraftPlans_PlanId_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."DraftPlans_PlanId_seq"
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: DraftPlans_PlanId_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."DraftPlans_PlanId_seq" OWNED BY public."DraftPlans"."PlanId";


--
-- Name: LeagueMovieSnapshots; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."LeagueMovieSnapshots" (
    "MovieId" integer NOT NULL,
    "SnapshotDate" date NOT NULL,
    "FrozenBoxOffice" numeric(18,2)
);


--
-- Name: Leagues; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."Leagues" (
    "LeagueId" integer NOT NULL,
    "LeagueName" character varying(100) NOT NULL,
    "AdminUserId" integer NOT NULL,
    "StartDate" date NOT NULL,
    "EndDate" date NOT NULL,
    "StartingNumber" integer NOT NULL,
    "BenchNumber" integer NOT NULL,
    "JoinPasswordHash" character varying(255),
    "PreferredReleaseDate" character varying(2) NOT NULL,
    "FreeAgentsAllowed" boolean DEFAULT false NOT NULL,
    "HasDrafted" boolean DEFAULT false NOT NULL,
    "IsDrafting" boolean DEFAULT false NOT NULL,
    "LeagueWinnerId" integer,
    "DraftUsersTurn" integer DEFAULT 0
);


--
-- Name: Leagues_LeagueId_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."Leagues_LeagueId_seq"
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: Leagues_LeagueId_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."Leagues_LeagueId_seq" OWNED BY public."Leagues"."LeagueId";


--
-- Name: Movies; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."Movies" (
    "MovieId" integer NOT NULL,
    "TMDBId" integer NOT NULL,
    "Title" character varying(200) NOT NULL,
    "Description" text,
    "PosterUrl" character varying(500),
    "Budget" numeric(18,2),
    "BoxOffice" numeric(18,2) NOT NULL,
    "USReleaseDate" date NOT NULL,
    "InternationalReleaseDate" date NOT NULL,
    "Status" character varying(50),
    "BackdropUrl" character varying(255),
    "DataRecent" boolean
);


--
-- Name: Movies_MovieId_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."Movies_MovieId_seq"
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: Movies_MovieId_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."Movies_MovieId_seq" OWNED BY public."Movies"."MovieId";


--
-- Name: RefreshTokens; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."RefreshTokens" (
    "Id" uuid DEFAULT gen_random_uuid() CONSTRAINT "RefreshTokens_id_not_null" NOT NULL,
    "UserId" integer,
    "Token" text,
    "ExpiresAt" date,
    "CreatedAt" timestamp with time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: TeamMovies; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."TeamMovies" (
    "TeamId" integer NOT NULL,
    "MovieId" integer NOT NULL,
    "DateAdded" date NOT NULL,
    "IsStarting" boolean NOT NULL,
    "OrderDrafted" integer NOT NULL,
    "LeagueId" integer,
    "AcquisitionType" public.acquisition_type DEFAULT 'DRAFT'::public.acquisition_type NOT NULL
);


--
-- Name: Teams; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."Teams" (
    "TeamId" integer NOT NULL,
    "LeagueId" integer NOT NULL,
    "OwnerUserId" integer NOT NULL,
    "TeamName" character varying(100),
    "DraftOrder" integer DEFAULT 0
);


--
-- Name: Teams_TeamId_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."Teams_TeamId_seq"
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: Teams_TeamId_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."Teams_TeamId_seq" OWNED BY public."Teams"."TeamId";


--
-- Name: TradeProposals; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."TradeProposals" (
    "TradeId" integer NOT NULL,
    "ProposingTeamId" integer NOT NULL,
    "TargetTeamId" integer NOT NULL,
    "OfferedMovieId" integer NOT NULL,
    "RequestedMovieId" integer NOT NULL,
    "CreatedAt" date NOT NULL,
    "Incentive" numeric,
    "ProcessedAt" date,
    "Status" public.trade_status NOT NULL
);


--
-- Name: TradeProposals_TradeId_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."TradeProposals_TradeId_seq"
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: TradeProposals_TradeId_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."TradeProposals_TradeId_seq" OWNED BY public."TradeProposals"."TradeId";


--
-- Name: Users; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."Users" (
    "UserId" integer NOT NULL,
    "Email" character varying(255) NOT NULL,
    "PasswordHash" character varying(255),
    "DisplayName" character varying(100) NOT NULL,
    "JoinDate" date,
    "Username" character varying(100) NOT NULL,
    "IsVerified" boolean DEFAULT false
);


--
-- Name: Users_UserId_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."Users_UserId_seq"
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: Users_UserId_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."Users_UserId_seq" OWNED BY public."Users"."UserId";


--
-- Name: VerificationCodes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."VerificationCodes" (
    "Id" integer NOT NULL,
    "UserId" integer,
    "Code" character varying(6) NOT NULL,
    "ExpiresAt" timestamp without time zone NOT NULL,
    "Used" boolean DEFAULT false
);


--
-- Name: VerificationCodes_Id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."VerificationCodes_Id_seq"
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: VerificationCodes_Id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."VerificationCodes_Id_seq" OWNED BY public."VerificationCodes"."Id";


--
-- Name: ContactRequests RequestId; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ContactRequests" ALTER COLUMN "RequestId" SET DEFAULT nextval('public."ContactRequests_RequestId_seq"'::regclass);


--
-- Name: DraftPlans PlanId; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."DraftPlans" ALTER COLUMN "PlanId" SET DEFAULT nextval('public."DraftPlans_PlanId_seq"'::regclass);


--
-- Name: Leagues LeagueId; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Leagues" ALTER COLUMN "LeagueId" SET DEFAULT nextval('public."Leagues_LeagueId_seq"'::regclass);


--
-- Name: Movies MovieId; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Movies" ALTER COLUMN "MovieId" SET DEFAULT nextval('public."Movies_MovieId_seq"'::regclass);


--
-- Name: Teams TeamId; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Teams" ALTER COLUMN "TeamId" SET DEFAULT nextval('public."Teams_TeamId_seq"'::regclass);


--
-- Name: TradeProposals TradeId; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TradeProposals" ALTER COLUMN "TradeId" SET DEFAULT nextval('public."TradeProposals_TradeId_seq"'::regclass);


--
-- Name: Users UserId; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Users" ALTER COLUMN "UserId" SET DEFAULT nextval('public."Users_UserId_seq"'::regclass);


--
-- Name: VerificationCodes Id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."VerificationCodes" ALTER COLUMN "Id" SET DEFAULT nextval('public."VerificationCodes_Id_seq"'::regclass);


--
-- Name: ContactRequests ContactRequests_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ContactRequests"
    ADD CONSTRAINT "ContactRequests_pkey" PRIMARY KEY ("RequestId");


--
-- Name: DraftPlans DraftPlans_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."DraftPlans"
    ADD CONSTRAINT "DraftPlans_pkey" PRIMARY KEY ("PlanId");


--
-- Name: LeagueMovieSnapshots LeagueMovieSnapshots_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."LeagueMovieSnapshots"
    ADD CONSTRAINT "LeagueMovieSnapshots_pkey" PRIMARY KEY ("MovieId", "SnapshotDate");


--
-- Name: Leagues Leagues_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Leagues"
    ADD CONSTRAINT "Leagues_pkey" PRIMARY KEY ("LeagueId");


--
-- Name: Movies Movies_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Movies"
    ADD CONSTRAINT "Movies_pkey" PRIMARY KEY ("MovieId");


--
-- Name: RefreshTokens RefreshTokens_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."RefreshTokens"
    ADD CONSTRAINT "RefreshTokens_pkey" PRIMARY KEY ("Id");


--
-- Name: TeamMovies TeamMovies_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TeamMovies"
    ADD CONSTRAINT "TeamMovies_pkey" PRIMARY KEY ("TeamId", "MovieId");


--
-- Name: Teams Teams_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Teams"
    ADD CONSTRAINT "Teams_pkey" PRIMARY KEY ("TeamId");


--
-- Name: TradeProposals TradeProposals_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TradeProposals"
    ADD CONSTRAINT "TradeProposals_pkey" PRIMARY KEY ("TradeId");


--
-- Name: Users Users_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Users"
    ADD CONSTRAINT "Users_pkey" PRIMARY KEY ("UserId");


--
-- Name: VerificationCodes VerificationCodes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."VerificationCodes"
    ADD CONSTRAINT "VerificationCodes_pkey" PRIMARY KEY ("Id");


--
-- Name: idx_contact_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_contact_user_id ON public."ContactRequests" USING btree ("UserId");


--
-- Name: VerificationCodes VerificationCodes_UserId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."VerificationCodes"
    ADD CONSTRAINT "VerificationCodes_UserId_fkey" FOREIGN KEY ("UserId") REFERENCES public."Users"("UserId");


--
-- Name: ContactRequests fk_user; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ContactRequests"
    ADD CONSTRAINT fk_user FOREIGN KEY ("UserId") REFERENCES public."Users"("UserId") ON DELETE SET NULL;


--
-- PostgreSQL database dump complete
--

\unrestrict iEa1HDRVM5KPe4vOd3NLvUK8LDVzpuztEM7j8MIMkf4ba5VKZcvIEBBTf11hb9r

