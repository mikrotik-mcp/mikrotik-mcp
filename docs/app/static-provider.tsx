"use client";
import { RootProvider } from "fumadocs-ui/provider/next";
import { useStaticSearch } from "fumadocs-core/search/client";
import type { ComponentProps } from "react";
import {
  SearchDialog,
  SearchDialogContent,
  SearchDialogHeader,
  SearchDialogOverlay,
  SearchDialogInput,
  SearchDialogList,
  SearchDialogClose,
  SearchDialogIcon,
} from "fumadocs-ui/components/dialog/search";
import type { DefaultSearchDialogProps } from "fumadocs-ui/components/dialog/search-default";

function LocalSearch(props: DefaultSearchDialogProps) {
  const search = useStaticSearch({ from: "/api/search.json" });
  return (
    <SearchDialog {...search} {...props}>
      <SearchDialogOverlay />
      <SearchDialogContent>
        <SearchDialogHeader>
          <SearchDialogIcon />
          <SearchDialogInput />
          <SearchDialogClose />
        </SearchDialogHeader>
        <SearchDialogList />
      </SearchDialogContent>
    </SearchDialog>
  );
}

export function StaticProvider(props: ComponentProps<typeof RootProvider>) {
  return <RootProvider {...props} search={{ SearchDialog: LocalSearch }} />;
}
